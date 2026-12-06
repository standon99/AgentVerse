// Read Universal LPC Spritesheet Generator data (sheet definitions, palettes,
// sprite files) without running any of its code. Layout facts mirrored here
// were read from its sources/ folder:
//  - sprite path: spritesheets/<layer path><anim>.png (recolor items) or
//    spritesheets/<layer path><anim>/<variant>.png (variant items)  [state/path.ts]
//  - 64px frames, rows per direction n,w,s,e                      [state/constants.ts]
//  - tool_rod: 128px frames, body "thrust" frames centred (+32,+32) [custom-animations.ts, canvas/draw-frames.ts]
//  - tool_hammer: 128px frames from a 4-row slash-layout source     [custom-animations.ts]
//  - lower zPos draws first (behind)                                [canvas/renderer.ts]
//  - recolor: exact (+-1) colour match from the palette's base ramp to the target ramp
import fs from 'node:fs';
import path from 'node:path';
import { load, Img } from './img.mjs';

export const BODY_TYPES = ['male', 'female', 'teen', 'child', 'muscular', 'pregnant'];
export const DIRS = { n: 0, w: 1, s: 2, e: 3 };

// ---------- licences ----------
export function classifyLicence(l) {
  const s = l.toUpperCase();
  if (s.includes('GPL')) return 'copyleft';
  if (s.includes('SA')) return 'share-alike';
  if (s.includes('CC0') || s.includes('PUBLIC DOMAIN')) return 'cc0';
  if (s.includes('OGA-BY') || s.includes('OGA BY')) return 'attribution';
  if (s.includes('CC-BY') || s.includes('CC BY')) return 'attribution';
  return 'unknown';
}
export function isAttributionOk(licences) {
  return (licences || []).some((l) => ['cc0', 'attribution'].includes(classifyLicence(l)));
}
export function attributionLicences(licences) {
  return (licences || []).filter((l) => ['cc0', 'attribution'].includes(classifyLicence(l)));
}

function layerEntries(def) {
  return Object.keys(def)
    .filter((k) => /^layer_\d+$/.test(k))
    .sort((a, b) => Number(a.slice(6)) - Number(b.slice(6)))
    .map((k) => ({ key: k, ...def[k] }));
}

// Credit entry that covers a sprite folder: the longest `file` prefix match.
export function creditForPath(def, p) {
  const norm = (s) => s.replace(/\/+$/, '');
  const target = norm(p.split('${')[0]);
  let best = null;
  for (const c of def.credits || []) {
    const f = norm(c.file || '');
    if (target === f || target.startsWith(f + '/') || (f === '' && true)) {
      if (!best || f.length > norm(best.file).length) best = c;
    }
  }
  return best;
}

export function partLicenceForBody(def, body) {
  const paths = layerEntries(def).map((l) => l[body]).filter(Boolean);
  if (!paths.length) return 'unsupported';
  for (const p of paths) {
    const c = creditForPath(def, p);
    const lic = c ? c.licenses : (def.credits || []).flatMap((x) => x.licenses || []);
    if (!isAttributionOk(lic)) return 'sa-only';
  }
  return 'attribution';
}

// ---------- generator project access ----------
export class Generator {
  constructor(root) {
    this.root = path.resolve(root);
    this.palettes = new Map();
    this.used = new Map(); // sprite file -> credit (for CREDITS files)
  }
  def(rel) {
    const f = path.join(this.root, 'sheet_definitions', rel);
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    d.__file = rel;
    return d;
  }
  palette(material, scheme = 'ulpc') {
    const key = `${material}/${scheme}`;
    if (!this.palettes.has(key)) {
      const f = path.join(this.root, 'palette_definitions', material, `${material}_${scheme}.json`);
      const meta = JSON.parse(fs.readFileSync(path.join(this.root, 'palette_definitions', material, `meta_${material}.json`), 'utf8'));
      this.palettes.set(key, { ramps: JSON.parse(fs.readFileSync(f, 'utf8')), base: meta.base });
    }
    return this.palettes.get(key);
  }
  // Build a colour map from the item's base ramp(s) to the requested ramp(s).
  // `colors` is either a string (single-slot items) or {color_1: 'x', ...}.
  colorMap(def, colors) {
    const map = [];
    if (!def.recolors || !colors) return map;
    const slots = def.recolors.material ? { color_1: def.recolors } : def.recolors;
    const wanted = typeof colors === 'string' ? { color_1: colors } : colors;
    for (const [slot, rc] of Object.entries(slots)) {
      const target = wanted[slot];
      if (!target) continue;
      const pal = this.palette(rc.material, 'ulpc');
      const base = rc.base || pal.base;
      const from = pal.ramps[base];
      const to = pal.ramps[target];
      if (!from || !to) throw new Error(`No ${rc.material} ramp "${!from ? base : target}" for ${def.name}`);
      for (let i = 0; i < from.length; i++) map.push([hex(from[i]), hex(to[i])]);
    }
    return map;
  }
  // Sprite file for a layer + animation (+ variant for variant-style items).
  spriteFile(layerPath, anim, variant) {
    const rel = variant ? `${layerPath}${anim}/${variant.replaceAll(' ', '_')}.png` : `${layerPath}${anim}.png`;
    return path.join(this.root, 'spritesheets', rel);
  }
  record(def, layerPath, file) {
    const c = creditForPath(def, layerPath);
    this.used.set(path.relative(this.root, file).replace(/\\/g, '/'), {
      part: def.name,
      def: def.__file,
      authors: c?.authors || [],
      licences: c?.licenses || [],
      chosen: attributionLicences(c?.licenses),
      urls: c?.urls || [],
      notes: c?.notes || '',
    });
    if (!isAttributionOk(c?.licenses)) throw new Error(`Licence rule: ${def.name} (${layerPath}) is not attribution-only licensable`);
  }
}

export function hex(h) {
  const s = h.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

export function recolor(img, map) {
  if (!map.length) return img;
  const out = img.clone();
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    for (const [f, t] of map) {
      if (Math.abs(d[i] - f[0]) <= 1 && Math.abs(d[i + 1] - f[1]) <= 1 && Math.abs(d[i + 2] - f[2]) <= 1) {
        d[i] = t[0]; d[i + 1] = t[1]; d[i + 2] = t[2];
        break;
      }
    }
  }
  return out;
}

// A character = list of parts {def, colors?, variant?}. Produces one composed
// frame (64x64 or 128x128 for tool animations) for an animation, direction, column.
//   anim: 'walk' | 'idle' | 'slash' | 'thrust' | 'sit' | 'tool_rod' | 'tool_hammer'
export function composeFrame(gen, body, parts, anim, dir, col) {
  const row = DIRS[dir];
  let size = 64;
  let bodyAnim = anim;
  let bodyCol = col;
  if (anim === 'tool_rod') {
    size = 128;
    bodyAnim = 'thrust';
    bodyCol = ROD_FRAMES[col];
  } else if (anim === 'tool_hammer') {
    size = 128;
    bodyAnim = 'slash';
    bodyCol = HAMMER_FRAMES[col];
  }
  const calls = [];
  for (const part of parts) {
    const def = part.def;
    for (const layer of layerEntries(def)) {
      const lp = layer[body];
      if (!lp) continue;
      const isCustom = !!layer.custom_animation;
      if (isCustom && layer.custom_animation !== anim) continue;
      if (!isCustom && size === 128 && !animList(def).includes(bodyAnim)) {
        // e.g. the hammer's walk-only in-hand layer during a tool animation
        continue;
      }
      let file;
      let sx;
      let sy;
      let sw;
      let dx = 0;
      let dy = 0;
      if (isCustom) {
        file = path.join(gen.root, 'spritesheets', `${lp}.png`);
        const src = load(file);
        if (anim === 'tool_hammer') {
          // single-animation (slash layout) source with 128px frames
          sw = src.h / 4;
          sx = HAMMER_FRAMES[col] * sw;
          sy = row * sw;
        } else {
          sw = 128;
          sx = col * 128;
          sy = row * 128;
        }
      } else {
        file = gen.spriteFile(lp, bodyAnim, part.variant);
        if (!fs.existsSync(file)) {
          if (part.optional) continue;
          throw new Error(`Missing ${bodyAnim} for ${def.name} (${body}): ${file}`);
        }
        sw = 64;
        sx = bodyCol * 64;
        sy = row * 64;
        if (size === 128) { dx = 32; dy = 32; }
      }
      gen.record(def, lp, file);
      calls.push({ z: layer.zPos ?? 100, file, sx, sy, sw, dx, dy, map: gen.colorMap(def, part.colors) });
    }
  }
  calls.sort((a, b) => a.z - b.z);
  const out = new Img(size, size);
  for (const c of calls) {
    const src = recolorCached(c.file, c.map);
    out.draw(src, c.sx, c.sy, c.sw, c.sw, c.dx, c.dy);
  }
  return out;
}

const recolorCache = new Map();
function recolorCached(file, map) {
  const key = file + JSON.stringify(map);
  if (!recolorCache.has(key)) recolorCache.set(key, recolor(load(file), map));
  return recolorCache.get(key);
}

// state/constants.ts ANIMATION_DEFAULTS: used when a definition omits `animations`.
export const ANIMATION_DEFAULTS = ['spellcast', 'thrust', 'walk', 'slash', 'shoot', 'hurt', 'watering'];
export function animList(def) {
  return def.animations || ANIMATION_DEFAULTS;
}

// From custom-animations.ts
export const ROD_FRAMES = [0, 1, 2, 3, 4, 5, 4, 4, 4, 5, 4, 2, 3];
export const HAMMER_FRAMES = [5, 5, 4, 4, 1, 0, 0, 0, 0];
