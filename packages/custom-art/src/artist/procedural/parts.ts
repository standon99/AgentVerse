// Building blocks shared by several archetypes: cloth (flags, banners, awnings), masonry, battlements,
// windows, doors, roofs and poles. Each draws onto a Painter in the kit's style.

import type { SeededRandom } from '@agent-village/sim';
import { OUTLINE_INDEX } from '../../kit/palette.js';
import { between, pickOne } from './archetype.js';
import { CLOTHS, FESTIVE_CLOTHS, MATERIALS, type ClothName } from './materials.js';
import { cylinderLight, tone, type Material, type Painter } from './painter.js';

// ---- Cloth -------------------------------------------------------------------------------------

export type ClothPattern = 'solid' | 'hstripes' | 'vstripes' | 'cross' | 'saltire' | 'chevron' | 'border' | 'quarters' | 'diagonal';
export type ClothShape = 'rect' | 'swallowtail' | 'pennant';
export type Emblem = 'none' | 'disc' | 'diamond' | 'star' | 'tower' | 'cross';

export interface ClothDesign {
  readonly cloths: readonly ClothName[];
  readonly pattern: ClothPattern;
  readonly emblem: Emblem;
  readonly shape: ClothShape;
}

const PATTERN_WORDS: Readonly<Record<string, ClothPattern>> = {
  striped: 'hstripes', stripes: 'hstripes', stripe: 'hstripes', banded: 'hstripes', tricolour: 'vstripes', tricolor: 'vstripes',
  cross: 'cross', nordic: 'cross', saltire: 'saltire', chevron: 'chevron', bordered: 'border', border: 'border',
  quartered: 'quarters', checked: 'quarters', chequered: 'quarters', checkered: 'quarters', diagonal: 'diagonal', plain: 'solid', solid: 'solid',
};
const EMBLEM_WORDS: Readonly<Record<string, Emblem>> = {
  sun: 'disc', circle: 'disc', moon: 'disc', disc: 'disc', dot: 'disc', star: 'star', diamond: 'diamond', gem: 'diamond', castle: 'tower', tower: 'tower', crest: 'tower',
};
const SHAPE_WORDS: Readonly<Record<string, ClothShape>> = { pennant: 'pennant', triangle: 'pennant', triangular: 'pennant', swallowtail: 'swallowtail', forked: 'swallowtail', guidon: 'swallowtail' };

/** A cloth design from the request's words and colours, with the rest chosen by the seed. */
export function designCloth(rng: SeededRandom, words: ReadonlySet<string>, named: readonly ClothName[], allowShapes = true): ClothDesign {
  const fromWords = <T>(table: Readonly<Record<string, T>>): T | undefined => {
    for (const w of words) if (table[w] !== undefined) return table[w];
    return undefined;
  };
  const pattern = fromWords(PATTERN_WORDS) ?? pickOne(rng, ['solid', 'hstripes', 'vstripes', 'cross', 'chevron', 'border', 'quarters', 'diagonal', 'saltire', 'hstripes'] as const);
  const emblem = fromWords(EMBLEM_WORDS) ?? (rng.chance(0.45) ? pickOne(rng, ['disc', 'diamond', 'star', 'tower', 'cross'] as const) : 'none');
  const shape = allowShapes ? (fromWords(SHAPE_WORDS) ?? pickOne(rng, ['rect', 'rect', 'swallowtail', 'pennant'] as const)) : 'rect';
  const cloths = [...named];
  // Fill to three colours that contrast: a light one with dark ones, never the same twice.
  const pool = rng.shuffled(FESTIVE_CLOTHS);
  for (const c of pool) {
    if (cloths.length >= 3) break;
    if (!cloths.includes(c)) cloths.push(c);
  }
  if (named.length === 1 && rng.chance(0.6) && !cloths.slice(0, 2).includes('white') && !cloths.slice(0, 2).includes('yellow')) cloths[1] = rng.chance(0.5) ? 'white' : 'yellow';
  return { cloths, pattern, emblem, shape };
}

/**
 * Draws a cloth hanging from its hoist at (x0, y0), `w` across and `h` down, fluttering in waves.
 * Shaded per column by the slope of the wave, so folds read even at 10 pixels.
 */
export function drawCloth(p: Painter, rng: SeededRandom, x0: number, y0: number, w: number, h: number, design: ClothDesign, options: { readonly wave?: boolean; readonly hanging?: boolean } = {}): void {
  const wave = options.wave ?? true;
  const phase = rng.next() * Math.PI * 2;
  const freq = (Math.PI * 2) / Math.max(6, w * 0.9);
  const mask = new Set<number>();
  const top: number[] = [];
  const key = (x: number, y: number): number => y * 4096 + x;
  for (let i = 0; i < w; i++) {
    const dy = wave ? Math.round(Math.sin(i * freq + phase) * (i < 2 ? 0 : 1)) : 0;
    let t = y0 + dy;
    let b = y0 + h - 1 + dy;
    if (design.shape === 'pennant') {
      const taper = Math.round((i / Math.max(1, w - 1)) * (h / 2 - 1));
      t += taper;
      b -= taper;
    }
    top.push(t);
    for (let y = t; y <= b; y++) {
      if (design.shape === 'swallowtail' && i >= w - Math.ceil(w * 0.3)) {
        const depth = i - (w - Math.ceil(w * 0.3));
        const mid = (t + b) / 2;
        if (Math.abs(y - mid) <= depth * 0.8) continue;
      }
      if (options.hanging === true) {
        // A hanging banner ends in a point at the bottom.
        const fromBottom = b - y;
        const centre = Math.abs(i - (w - 1) / 2);
        if (fromBottom < centre * 0.8 - 0.5) continue;
      }
      mask.add(key(x0 + i, y));
    }
  }
  const inside = (x: number, y: number): boolean => mask.has(key(x, y));
  const c = design.cloths.map((n) => CLOTHS[n]);
  const c0 = c[0] ?? CLOTHS.red;
  const c1 = c[1] ?? CLOTHS.white;
  const c2 = c[2] ?? CLOTHS.yellow;
  const pick = (u: number, v: number): Material => {
    switch (design.pattern) {
      case 'solid':
        return c0;
      case 'hstripes':
        return Math.floor(v * 3) % 2 === 1 ? c1 : c0;
      case 'vstripes':
        return [c0, c1, c2][Math.min(2, Math.floor(u * 3))] ?? c0;
      case 'cross':
        return Math.abs(v - 0.5) < 0.14 || Math.abs(u - 0.36) < 0.09 ? c1 : c0;
      case 'saltire':
        return Math.abs(v - u) < 0.13 || Math.abs(v - (1 - u)) < 0.13 ? c1 : c0;
      case 'chevron':
        return u < 0.5 * (1 - Math.abs(v - 0.5) * 2) ? c1 : c0;
      case 'border':
        return u < 0.12 || u > 0.88 || v < 0.16 || v > 0.84 ? c1 : c0;
      case 'quarters':
        return u < 0.5 !== v < 0.5 ? c1 : c0;
      case 'diagonal':
        return v > u ? c1 : c0;
    }
  };
  p.part({ x0, y0: y0 - 2, x1: x0 + w, y1: y0 + h + 2 }, inside, (x, y) => {
    const i = x - x0;
    const u = i / Math.max(1, w - 1);
    const v = (y - (top[i] ?? y0)) / Math.max(1, h - 1);
    const slope = wave ? Math.cos(i * freq + phase) : 0;
    const level = 0.72 + slope * 0.22 - v * 0.12;
    return tone(pick(u, v), level);
  });
  drawEmblem(p, x0 + Math.round(w * (design.pattern === 'cross' ? 0.36 : 0.48)), y0 + Math.round(h * 0.45), Math.max(2, Math.floor(Math.min(w, h) / 4)), design, c1, c2);
}

function drawEmblem(p: Painter, cx: number, cy: number, r: number, design: ClothDesign, c1: Material, c2: Material): void {
  if (design.emblem === 'none') return;
  // Contrast with what is under it: the third colour, or the second when the pattern is plain.
  const m = design.pattern === 'solid' ? c1 : c2;
  const hi = tone(m, 1);
  const lo = tone(m, 0.55);
  const put = (x: number, y: number, c: number): void => p.paint(x, y, c);
  switch (design.emblem) {
    case 'disc':
      for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (x * x + y * y <= r * r + 1) put(cx + x, cy + y, x + y < 0 ? hi : lo);
      break;
    case 'diamond':
      for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (Math.abs(x) + Math.abs(y) <= r) put(cx + x, cy + y, x + y < 0 ? hi : lo);
      break;
    case 'star':
      for (let i = -r; i <= r; i++) {
        put(cx + i, cy, hi);
        put(cx, cy + i, hi);
      }
      for (let i = -r + 1; i <= r - 1; i++) {
        put(cx + i, cy + i, lo);
        put(cx + i, cy - i, lo);
      }
      break;
    case 'cross':
      for (let i = -r; i <= r; i++) {
        put(cx + i, cy, hi);
        put(cx, cy + i, hi);
        put(cx + i, cy + 1, lo);
      }
      break;
    case 'tower':
      for (let y = -r + 1; y <= r; y++) for (let x = -r + 1; x <= r - 1; x++) put(cx + x, cy + y, x < 0 ? hi : lo);
      for (let x = -r + 1; x <= r - 1; x += 2) put(cx + x, cy - r, hi);
      put(cx, cy + r, tone(m, 0));
      put(cx, cy + r - 1, tone(m, 0));
      break;
  }
}

// ---- Poles -------------------------------------------------------------------------------------

/** A two-pixel pole (lit left, dark right) with an outline, from `top` to `bottom`, standing at `x` (left pixel). */
export function drawPole(p: Painter, x: number, top: number, bottom: number, material: Material = MATERIALS.wood): void {
  p.part({ x0: x - 1, y0: top, x1: x + 2, y1: bottom }, (px, py) => px >= x - 1 && px <= x + 2 && py >= top && py <= bottom, (px) => tone(material, px === x ? 0.85 : 0.3), { openBottom: true });
}

/** A small flag on its own pole, for the tops of towers, tents and carts. Returns nothing; draws upward from (x, baseY). */
export function drawTopFlag(p: Painter, rng: SeededRandom, x: number, baseY: number, poleHeight: number, cloths: readonly ClothName[], words: ReadonlySet<string> = new Set()): void {
  const top = baseY - poleHeight;
  drawPole(p, x, top, baseY, MATERIALS.darkWood);
  p.set(x, top - 1, OUTLINE_INDEX);
  p.set(x + 1, top - 1, OUTLINE_INDEX);
  const picked = designCloth(rng, words, cloths, true);
  // A small flag reads only in bold shapes: plain or one stripe, unless the request named a pattern.
  const patternNamed = [...words].some((w) => PATTERN_WORDS[w] !== undefined);
  const design: ClothDesign = patternNamed ? picked : { ...picked, pattern: pickOne(rng, ['solid', 'solid', 'hstripes', 'border', 'vstripes'] as const) };
  const fw = Math.max(7, Math.min(12, Math.round(poleHeight * 0.75)));
  const fh = Math.max(5, Math.min(8, Math.round(poleHeight * 0.5)));
  drawCloth(p, rng, x + 2, top + 1, fw, fh, { ...design, emblem: fw >= 11 ? design.emblem : 'none' });
}

// ---- Masonry -----------------------------------------------------------------------------------

export interface WallStyle {
  readonly material: Material;
  /** Rows per course of stone (4 or 5 reads as LPC masonry at this size). */
  readonly course: number;
  /** Pixels per block along a course. */
  readonly block: number;
  /** Vertical seams instead of courses: plank walls. */
  readonly planks?: boolean;
  /** A round tower: light falls off around the curve instead of in flat bands. */
  readonly round?: boolean;
}

/**
 * A lit wall face: light bands across the width (lit left, shaded right, a dark last column),
 * courses with mortar one ramp step below, staggered joints and a few blocks a step lighter or
 * darker so it does not read as wallpaper.
 */
export function wallTone(style: WallStyle, x: number, y: number, x0: number, x1: number, y0: number, seed: number): number {
  const m = style.material;
  const n = m.length;
  const u = (x - x0) / Math.max(1, x1 - x0);
  let step = style.round === true ? Math.max(0, Math.min(n - 1, Math.round(cylinderLight(u) * (n - 1)))) : u < 0.42 ? n - 1 : u < 0.72 ? n - 2 : u < 0.9 ? n - 3 : Math.max(0, n - 4);
  const ry = y - y0;
  if (style.planks === true) {
    const seam = (x - x0) % style.block === 0;
    if (seam) return m[Math.max(0, step - 2)] ?? OUTLINE_INDEX;
    if (ry % (style.course * 4) === style.course * 4 - 1) return m[Math.max(0, step - 1)] ?? OUTLINE_INDEX;
    return m[step] ?? OUTLINE_INDEX;
  }
  const course = Math.floor(ry / style.course);
  const inCourse = ry % style.course;
  if (inCourse === style.course - 1) return m[Math.max(0, step - 2)] ?? OUTLINE_INDEX;
  const offset = course % 2 === 0 ? 0 : Math.floor(style.block / 2);
  if ((x - x0 + offset) % style.block === 0) return m[Math.max(0, step - 2)] ?? OUTLINE_INDEX;
  const blockId = Math.floor((x - x0 + offset) / style.block) * 31 + course * 17 + seed;
  const jitter = hash(blockId) % 7;
  if (jitter === 0) step = Math.min(n - 1, step + 1);
  else if (jitter === 1) step = Math.max(0, step - 1);
  return m[step] ?? OUTLINE_INDEX;
}

export function hash(n: number): number {
  let h = n | 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return (h ^ (h >>> 16)) >>> 0;
}

/** A masonry block (tower body, keep wall). */
export function drawWall(p: Painter, x0: number, y0: number, x1: number, y1: number, style: WallStyle, seed: number, options: { readonly openBottom?: boolean } = {}): void {
  p.part({ x0, y0, x1, y1 }, (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1, (x, y) => wallTone(style, x, y, x0, x1, y0, seed), options);
}

/**
 * A parapet with merlons along the top of a wall from x0 to x1: a ledge one pixel wider each
 * side, a shadow line under it, and evenly spaced merlons on top. Returns the top row used.
 */
export function drawBattlements(p: Painter, x0: number, x1: number, wallTop: number, material: Material, options: { readonly ledge?: number; readonly merlon?: number; readonly gap?: number; readonly height?: number } = {}): number {
  const ledge = options.ledge ?? 1;
  const lx0 = x0 - ledge;
  const lx1 = x1 + ledge;
  const bandH = 4;
  const bandTop = wallTop - bandH + 1;
  // Shadow cast by the ledge onto the wall below it.
  for (let x = x0 + 1; x < x1; x++) p.paint(x, wallTop + 1, tone(material, 0));
  p.box({ x0: lx0, y0: bandTop, x1: lx1, y1: wallTop }, material, { light: (u, v) => 0.95 - u * 0.6 - v * 0.2 });
  const mw = options.merlon ?? 5;
  const gap = options.gap ?? 3;
  const mh = options.height ?? 5;
  const span = lx1 - lx0 + 1;
  const count = Math.max(2, Math.floor((span + gap) / (mw + gap)));
  const used = count * mw + (count - 1) * gap;
  const start = lx0 + Math.floor((span - used) / 2);
  for (let i = 0; i < count; i++) {
    const mx = start + i * (mw + gap);
    p.box({ x0: mx, y0: bandTop - mh, x1: mx + mw - 1, y1: bandTop }, material, { light: (u) => 0.95 - u * 0.5 - (i / count) * 0.25 });
  }
  return bandTop - mh;
}

/** A conical or pyramid roof over x0..x1 with its eaves at `eaveY`; returns the apex row. */
export function drawConeRoof(p: Painter, x0: number, x1: number, eaveY: number, height: number, material: Material): number {
  const cx = (x0 + x1) / 2;
  const apex = eaveY - height;
  // A row of shade under the eaves.
  for (let x = x0 + 2; x <= x1 - 2; x++) p.paint(x, eaveY + 1, tone(material, 0));
  p.polygon([[cx, apex], [x1 + 1, eaveY + 1], [x0, eaveY + 1]], (x, y) => {
    const half = Math.max(1, ((y - apex) / height) * ((x1 - x0) / 2));
    const u = (x - (cx - half)) / (2 * half);
    const shingle = (eaveY - y) % 3 === 0;
    const tick = (x + Math.floor((eaveY - y) / 3) * 2) % 4 === 0 && (eaveY - y) % 3 === 1;
    let level = cylinderLight(Math.max(0, Math.min(1, u)));
    if (shingle) level -= 0.3;
    if (tick) level -= 0.15;
    return tone(material, level);
  });
  return apex;
}

// ---- Openings ----------------------------------------------------------------------------------

export type WindowKind = 'slit' | 'arched' | 'square' | 'round';

/** A window centred at (cx, y) top row; dark inside, a lit sill below. */
export function drawWindow(p: Painter, kind: WindowKind, cx: number, y: number, wall: Material, glow = false): void {
  const dark = glow ? tone(MATERIALS.glow, 0.4) : 24;
  const darker = glow ? tone(MATERIALS.glow, 0.9) : 2;
  const sill = tone(wall, 1);
  switch (kind) {
    case 'slit':
      for (let dy = 0; dy < 6; dy++) {
        p.paint(cx, y + dy, OUTLINE_INDEX);
        p.paint(cx + 1, y + dy, dy === 0 ? OUTLINE_INDEX : dark);
      }
      p.paint(cx, y + 6, sill);
      p.paint(cx + 1, y + 6, sill);
      break;
    case 'arched': {
      for (let dy = 0; dy < 8; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (dy === 0 && Math.abs(dx) > 0) continue;
          if (dy === 1 && Math.abs(dx) > 1) continue;
          const edge = Math.abs(dx) === 2 || (dy === 1 && Math.abs(dx) === 1) || dy === 0;
          p.paint(cx + dx, y + dy, edge ? OUTLINE_INDEX : dx < 0 ? darker : dark);
        }
      }
      for (let dx = -2; dx <= 2; dx++) p.paint(cx + dx, y + 8, sill);
      break;
    }
    case 'square': {
      for (let dy = 0; dy < 6; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const edge = Math.abs(dx) === 2 || dy === 0 || dy === 5;
          const mullion = dx === 0 || dy === 2;
          p.paint(cx + dx, y + dy, edge ? OUTLINE_INDEX : mullion ? tone(MATERIALS.darkWood, 0.6) : dark);
        }
      }
      for (let dx = -3; dx <= 3; dx++) p.paint(cx + dx, y + 6, sill);
      break;
    }
    case 'round': {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const d = dx * dx + dy * dy;
          if (d > 5) continue;
          p.paint(cx + dx, y + 2 + dy, d >= 4 ? OUTLINE_INDEX : dark);
        }
      }
      break;
    }
  }
}

/** An arched wooden door standing on `bottom`, centred at cx. */
export function drawDoor(p: Painter, cx: number, bottom: number, w: number, h: number, wood: Material = MATERIALS.wood): void {
  const x0 = cx - Math.floor(w / 2);
  const x1 = x0 + w - 1;
  const top = bottom - h + 1;
  const r = Math.floor(w / 2);
  const inside = (x: number, y: number): boolean => {
    if (x < x0 || x > x1 || y > bottom || y < top) return false;
    if (y >= top + r) return true;
    const dx = x - (x0 + x1) / 2;
    const dy = top + r - y;
    return dx * dx + dy * dy <= (r + 0.5) * (r + 0.5);
  };
  p.part({ x0, y0: top, x1, y1: bottom }, inside, (x, y) => {
    const plank = (x - x0) % 3 === 0;
    const band = y === bottom - Math.floor(h * 0.3) || y === top + Math.floor(h * 0.4);
    const u = (x - x0) / Math.max(1, w - 1);
    if (band) return tone(MATERIALS.iron, 0.6);
    return tone(wood, (plank ? 0.35 : 0.85) - u * 0.4);
  }, { openBottom: true });
  // Handle.
  p.paint(x1 - 2, bottom - Math.floor(h / 2), tone(MATERIALS.gold, 0.8));
}

/** Rows to put windows on, from just under `top` down to `bottom`, about `spacing` apart. */
export function windowRows(rng: SeededRandom, top: number, bottom: number, spacing: number): number[] {
  const rows: number[] = [];
  for (let y = top + between(rng, 0, 3); y + 8 < bottom; y += spacing) rows.push(y);
  return rows;
}
