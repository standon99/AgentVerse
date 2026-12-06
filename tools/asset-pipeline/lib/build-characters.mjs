// Import villager parts from the Universal LPC Spritesheet Character Generator.
// Every check that cannot be passed throws: nothing is guessed.
import fs from 'node:fs';
import path from 'node:path';
import { Img, load } from './img.mjs';
import { partLicenceForBody, creditForPath } from './generator.mjs';
import { loadGeneratorCredits } from './csv.mjs';
import { CATALOGUE, BODY_TYPES } from './catalogue.mjs';
import { BASE_SHEET, GAME_ANIMATIONS, DIRECTIONS } from '../runtime/animations.mjs';
import { normaliseLicence } from '../runtime/licences.mjs';
import { recolorPixels } from '../runtime/compose.mjs';

const GEN_REPO = 'https://github.com/liberatedpixelcup/Universal-LPC-Spritesheet-Character-Generator';
const MATERIALS = ['body', 'eye', 'hair', 'cloth', 'metal', 'wood'];
// Which game animations a tool part exists for.
const TOOL_ACTIONS = { 'tool.fishing_rod': ['tool_rod'], 'tool.hammer': ['tool_hammer'], 'tool.axe': ['tool_axe'], 'tool.pickaxe': ['tool_axe'], 'tool.watering_can': ['watering'] };

export function buildCharacters(genRoot, outDir, files) {
  const root = path.resolve(genRoot);
  const credits = loadGeneratorCredits(path.join(root, 'CREDITS.csv'));
  const readJson = (...p) => JSON.parse(fs.readFileSync(path.join(root, ...p), 'utf8'));

  // ---- palettes (ulpc scheme only: the generator's default for every material)
  const materials = {};
  for (const m of MATERIALS) {
    const meta = readJson('palette_definitions', m, `meta_${m}.json`);
    const ramps = readJson('palette_definitions', m, `${m}_ulpc.json`);
    const len = Object.values(ramps)[0].length;
    for (const [k, v] of Object.entries(ramps)) if (v.length !== len) throw new Error(`${m} ramp ${k} has ${v.length} colours, expected ${len}`);
    if (!ramps[meta.base]) throw new Error(`${m}: default base ramp "${meta.base}" missing`);
    materials[m] = { label: meta.label, base: meta.base, ramps, source: `palette_definitions/${m}/${m}_ulpc.json` };
  }

  const parts = {};
  const report = { dropped: [], excluded: [] };
  for (const entry of CATALOGUE) {
    try {
      importEntry(...entry);
    } catch (e) {
      if (!e.exclude) throw e;
      // the part's art does not use the ramps its definition declares: leave it out, say why
      report.excluded.push(e.message);
      const id = entry[0];
      for (const k of Object.keys(files)) if (files[k].part === id || files[k].part?.startsWith(id + '.')) delete files[k];
      fs.rmSync(path.join(outDir, 'characters/parts', id), { recursive: true, force: true });
      for (const k of Object.keys(parts)) if (k === id || k.startsWith(id + '.')) delete parts[k];
    }
  }

  function importEntry(id, category, defPath, opts = {}) {
    const def = readJson('sheet_definitions', defPath);
    for (const b of BODY_TYPES) {
      const lic = partLicenceForBody(def, b);
      if (lic === 'sa-only') throw new Error(`${id}: not attribution-licensable for ${b}`);
    }
    const bodies = BODY_TYPES.filter((b) => partLicenceForBody(def, b) === 'attribution');
    if (!bodies.length) throw new Error(`${id}: supports none of ${BODY_TYPES.join(', ')}`);

    if (def.recolors) {
      parts[id] = importPart({ id, category, def, defPath, bodies, recolor: recolorSlots(def, materials, id), variant: null });
    } else {
      if (!def.variants?.length) throw new Error(`${id}: neither recolors nor variants`);
      const proof = proveClothRecolor(root, def, bodies, materials.cloth);
      if (proof.ok) {
        parts[id] = importPart({ id, category, def, defPath, bodies, variant: proof.base,
          recolor: [{ slot: 'color_1', label: 'Colour', material: 'cloth', base: proof.base, verified: proof.note }] });
      } else {
        report.dropped.push(`${id}: per-colour files are not a plain cloth-ramp recolour (${proof.note}); imported fixed colours ${opts.variants.join(', ')}`);
        for (const v of opts.variants || []) {
          if (!def.variants.includes(v)) throw new Error(`${id}: no variant ${v}`);
          parts[`${id}.${v}`] = importPart({ id: `${id}.${v}`, category, def, defPath, bodies, variant: v, recolor: [] });
        }
      }
    }
  }

  function importPart({ id, category, def, defPath, bodies, variant, recolor }) {
    const layers = [];
    const byKey = new Map();
    for (const key of Object.keys(def).filter((k) => /^layer_\d+$/.test(k)).sort((a, b) => Number(a.slice(6)) - Number(b.slice(6)))) {
      const L = def[key];
      for (const b of bodies) {
        const lp = L[b];
        if (!lp) continue;
        if (lp.includes('${')) throw new Error(`${id}: layer path depends on other selections (${lp}); not supported`);
        const custom = L.custom_animation || null;
        if (custom && !Object.values(GAME_ANIMATIONS).some((a) => a.tool === custom)) continue;
        const k = `${key}|${lp}|${variant}`;
        if (!byKey.has(k)) byKey.set(k, { key, lp, custom, zPos: L.zPos ?? 100, bodies: [] });
        byKey.get(k).bodies.push(b);
      }
    }
    for (const e of byKey.values()) {
      const rel = `characters/parts/${id}/${e.key}.${e.bodies.join('+')}.png`;
      const out = path.join(outDir, rel);
      const sources = [];
      let frames = {};
      let img;
      if (e.custom) {
        const src = path.join(root, 'spritesheets', `${e.lp}.png`);
        if (!fs.existsSync(src)) throw new Error(`${id}: missing ${src}`);
        img = load(src).clone();
        const size = img.h / 4;
        if (size !== 128) throw new Error(`${id}: ${e.lp} is not four 128px rows`);
        frames = { [e.custom]: img.w / size };
        for (const a of Object.values(GAME_ANIMATIONS).filter((a) => a.tool === e.custom))
          for (const f of a.frames) if (f.toolCol >= img.w / size) throw new Error(`${id}: ${e.lp} lacks column ${f.toolCol}`);
        sources.push(`${e.lp}.png`);
      } else {
        img = new Img(BASE_SHEET.width, BASE_SHEET.height);
        for (const [base, spec] of Object.entries(BASE_SHEET.animations)) {
          const relSrc = variant ? `${e.lp}${base}/${variant}.png` : `${e.lp}${base}.png`;
          const src = path.join(root, 'spritesheets', relSrc);
          if (!fs.existsSync(src)) continue;
          const s = load(src);
          if (s.h !== 256 || s.w % 64) throw new Error(`${id}: ${relSrc} is ${s.w}x${s.h}, expected 4 rows of 64px frames`);
          const n = s.w / 64;
          if (n > spec.maxFrames) throw new Error(`${id}: ${relSrc} has ${n} frames, sheet allows ${spec.maxFrames}`);
          img.draw(s, 0, 0, s.w, 256, 0, spec.row * 64);
          frames[base] = n;
          sources.push(`${e.lp}${base}.png`); // CREDITS.csv keys variant folders by animation
        }
        if (!Object.keys(frames).length) throw new Error(`${id}: ${e.lp} has none of the base animations`);
      }
      // per-file credits from CREDITS.csv; every source must be listed and attribution-licensable
      const fileCredits = mergeCredits(sources.map((s) => {
        // CREDITS.csv per file; else the sheet definition's credit for the folder holding it
        let c = credits.get(s);
        let via = 'CREDITS.csv';
        if (!c) {
          const d = creditForPath(def, s);
          if (!d) throw new Error(`${id}: ${s} has no row in CREDITS.csv and no covering credit in its sheet definition`);
          c = { notes: d.notes || '', authors: d.authors || [], licenses: d.licenses || [], urls: d.urls || [] };
          via = `sheet definition credit for ${d.file}`;
        }
        const usedUnder = [...new Set(c.licenses.map(normaliseLicence).filter(Boolean))];
        if (!usedUnder.length) throw new Error(`${id}: ${s} offers no allowed licence (${c.licenses.join(', ')})`);
        if (!c.authors.length) throw new Error(`${id}: ${s} lists no author`);
        const urls = c.urls.length ? c.urls : [];
        if (!urls.length) throw new Error(`${id}: ${s} lists no source URL`);
        return { source: `lpc-generator/spritesheets/${s}`, authors: c.authors, licensesOffered: c.licenses, usedUnder, urls, notes: c.notes, creditFrom: via };
      }));
      fs.mkdirSync(path.dirname(out), { recursive: true });
      img.save(out);
      files[rel] = { kind: 'character-part', part: id, credits: fileCredits };
      layers.push({ name: e.key, zPos: e.zPos, bodyTypes: e.bodies, file: rel, custom: e.custom, frames, _img: img });
    }
    // verify recolour ramps really occur in the art
    // A slot whose base colours never occur is inert: drop it and say so.
    // If every slot is inert the data is wrong: fail.
    if (recolor.length) {
      const live = recolor.filter((r) => {
        const ramp = materials[r.material].ramps[r.base].map(hexRgb);
        return layers.some((l) => ramp.some((c) => hasColour(l._img, c)));
      });
      if (!live.length) throw Object.assign(new Error(`${id}: none of its declared recolour ramps (${recolor.map((r) => `${r.material}/${r.base}`).join(', ')}) occur in its sprites`), { exclude: true });
      for (const r of recolor) if (!live.includes(r)) report.dropped.push(`${id}: ${r.material} recolour slot ${r.slot} dropped, its base colours do not occur in the sprites`);
      recolor = live;
    }
    // which game animations each body type can play with this part
    const animations = {};
    for (const b of bodies) {
      const ls = layers.filter((l) => l.bodyTypes.includes(b));
      const ok = [];
      for (const [name, a] of Object.entries(GAME_ANIMATIONS)) {
        const baseLayers = ls.filter((l) => !l.custom);
        const customHit = ls.some((l) => l.custom === a.tool);
        const baseOk = baseLayers.length > 0 && baseLayers.every((l) => a.frames.every((f) => (l.frames[f.base] ?? 0) > f.col));
        if (id.startsWith('tool.')) {
          if ((TOOL_ACTIONS[id] || []).includes(name) && (customHit || baseOk)) ok.push(name);
          else if (name === 'walk' && baseOk) ok.push(name);
        } else if (baseOk && (!a.tool || true)) ok.push(name);
      }
      animations[b] = ok;
    }
    const allCredits = mergeCredits(layers.flatMap((l) => files[l.file].credits));
    return {
      category,
      name: def.name + (variant && !recolor.length ? ` (${variant})` : ''),
      bodyTypes: bodies,
      source: `lpc-generator/sheet_definitions/${defPath}`,
      matchBodyColor: !!def.match_body_color,
      recolor: recolor.map(({ slot, label, material, base, verified }) => ({ slot, label, material, base, ...(verified ? { verified } : {}) })),
      ...(id.startsWith('tool.') ? { actions: TOOL_ACTIONS[id] } : {}),
      layers: layers.map(({ _img, ...l }) => ({ ...l, custom: l.custom || undefined, behindBody: l.zPos < 10 })),
      animations,
      authors: [...new Set(allCredits.flatMap((c) => c.authors))],
    };
  }

  return { materials, parts, report, generatorRepo: GEN_REPO };
}

function recolorSlots(def, materials, id) {
  const rc = def.recolors;
  const slots = rc.material ? { color_1: rc } : rc;
  return Object.entries(slots).map(([slot, s]) => {
    const m = materials[s.material];
    if (!m) throw new Error(`${id}: unknown recolour material ${s.material}`);
    const base = s.base || m.base;
    if (!m.ramps[base]) throw new Error(`${id}: ${s.material} has no ramp "${base}"`);
    return { slot, label: s.label || s.type_name || s.material, material: s.material, base };
  });
}

// Prove that a per-colour part is the base colour file recoloured by cloth ramps:
// recolour the base variant's walk sheet to three other colours and compare
// with the shipped files pixel by pixel (+-1 per channel, alpha exact).
function proveClothRecolor(root, def, bodies, cloth) {
  const lp = Object.keys(def).filter((k) => /^layer_\d+$/.test(k)).map((k) => def[k][bodies[0]]).find(Boolean);
  const base = ['white', ...def.variants].find((v) => def.variants.includes(v) && cloth.ramps[v]);
  if (!base) return { ok: false, note: 'no variant matches a cloth ramp name' };
  const anim = fs.existsSync(path.join(root, 'spritesheets', `${lp}walk/${base}.png`)) ? 'walk' : 'idle';
  const tests = def.variants.filter((v) => v !== base && cloth.ramps[v]).slice(0, 3);
  if (tests.length < 2) return { ok: false, note: 'too few cloth-named variants to test' };
  const src = load(path.join(root, 'spritesheets', `${lp}${anim}/${base}.png`));
  for (const t of tests) {
    const want = load(path.join(root, 'spritesheets', `${lp}${anim}/${t}.png`));
    const map = cloth.ramps[base].map((c, i) => [hexRgb(c), hexRgb(cloth.ramps[t][i])]);
    const got = { width: src.w, height: src.h, data: Buffer.from(src.data) };
    recolorPixels(got, map);
    if (want.w !== src.w || want.h !== src.h) return { ok: false, note: `${t} has a different size` };
    let bad = 0;
    for (let i = 0; i < got.data.length; i += 4) {
      if (got.data[i + 3] !== want.data[i + 3]) { bad++; continue; }
      if (!got.data[i + 3]) continue;
      if (Math.abs(got.data[i] - want.data[i]) > 1 || Math.abs(got.data[i + 1] - want.data[i + 1]) > 1 || Math.abs(got.data[i + 2] - want.data[i + 2]) > 1) bad++;
    }
    if (bad) return { ok: false, note: `${base}->${t}: ${bad} pixels differ` };
  }
  return { ok: true, base, note: `${base} recoloured to ${tests.join(', ')} matched the shipped files exactly (${anim} sheet)` };
}

function hexRgb(h) {
  const s = h.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}
function hasColour(img, c) {
  const d = img.data;
  for (let i = 0; i < d.length; i += 4)
    if (d[i + 3] && Math.abs(d[i] - c[0]) <= 1 && Math.abs(d[i + 1] - c[1]) <= 1 && Math.abs(d[i + 2] - c[2]) <= 1) return true;
  return false;
}

// Merge credit records that share authors+licences+urls, keeping all sources.
export function mergeCredits(list) {
  const m = new Map();
  for (const c of list) {
    const k = JSON.stringify([c.authors, c.usedUnder, c.urls, c.licensesOffered, c.creditFrom]);
    if (!m.has(k)) m.set(k, { ...c, sources: [] });
    const e = m.get(k);
    for (const s of c.sources || [c.source]) if (!e.sources.includes(s)) e.sources.push(s);
    delete e.source;
  }
  return [...m.values()];
}

export { DIRECTIONS };
