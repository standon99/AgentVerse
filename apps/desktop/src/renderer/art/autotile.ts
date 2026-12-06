import type { AutotileEntry, AutotileQuad, TerrainSet } from './manifest.js';

/**
 * LPC "blob + inner corner" autotiling, ported from tools/asset-pipeline/runtime/autotile.mjs
 * (tests compare the two). A cell's neighbour mask has one bit per neighbour in the same region;
 * the manifest's 256-entry table says, per mask, which whole tile or which four 16px quarters to draw.
 */

export const N = 1;
export const NE = 2;
export const E = 4;
export const SE = 8;
export const S = 16;
export const SW = 32;
export const W = 64;
export const NW = 128;

/** Neighbour offsets and their bits, in a fixed order. */
const NEIGHBOURS: readonly (readonly [dx: number, dy: number, bit: number])[] = [
  [0, -1, N],
  [1, -1, NE],
  [1, 0, E],
  [1, 1, SE],
  [0, 1, S],
  [-1, 1, SW],
  [-1, 0, W],
  [-1, -1, NW],
];

export function maskOf(inRegion: (x: number, y: number) => boolean, x: number, y: number): number {
  let mask = 0;
  for (const [dx, dy, bit] of NEIGHBOURS) {
    if (inRegion(x + dx, y + dy)) mask |= bit;
  }
  return mask;
}

/** A deterministic number in [0, 1) per cell, so variants never flicker on redraw. */
export function cellHash(x: number, y: number, salt = 0): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(salt, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function pickFill(set: TerrainSet, x: number, y: number, salt = 0): readonly [number, number] {
  const weights = set.fillWeights ?? set.fills.map(() => 1);
  const total = weights.reduce((a, b) => a + b, 0);
  let r = cellHash(x, y, salt) * total;
  for (let i = 0; i < set.fills.length; i++) {
    r -= weights[i] ?? 0;
    if (r < 0) return set.fills[i] as readonly [number, number];
  }
  return set.fills[set.fills.length - 1] as readonly [number, number];
}

/** A rectangle of the terrain sheet drawn at an offset inside a cell. Pixels. */
export interface CellOp {
  readonly sx: number;
  readonly sy: number;
  readonly w: number;
  readonly h: number;
  readonly dx: number;
  readonly dy: number;
}

/**
 * Draw operations for one cell of one region. `setFor` may give a different set per quadrant
 * (water banks take their style from the ground beside them); all sets share the same layout.
 * A whole tile is used only when every non-fill quadrant agrees on the set.
 */
export function cellOps(
  table: readonly AutotileEntry[],
  setFor: (quad: AutotileQuad | null) => TerrainSet,
  mask: number,
  x: number,
  y: number,
  tile: number,
  salt: number,
): CellOp[] {
  const entry = table[mask];
  if (!entry) {
    throw new Error(`No autotile entry for mask ${mask}`);
  }
  const sets = entry.quads.map((q) => (q.type === 'fill' ? null : setFor(q)));
  const nonFill = sets.filter((s): s is TerrainSet => s !== null);
  const fillSet = nonFill[0] ?? setFor(null);
  const fill = pickFill(fillSet, x, y, salt);
  const half = tile / 2;
  const at = (set: TerrainSet, source: { readonly from: string; readonly x?: number; readonly y?: number }): readonly [number, number] => {
    if (source.from === 'fill') return fill;
    const origin = source.from === 'blob' ? set.blob : set.inner;
    return [origin[0] + (source.x ?? 0), origin[1] + (source.y ?? 0)];
  };
  const first = nonFill[0];
  if (entry.whole && nonFill.every((s) => s === first)) {
    const [tx, ty] = at(first ?? fillSet, entry.whole);
    return [{ sx: tx * tile, sy: ty * tile, w: tile, h: tile, dx: 0, dy: 0 }];
  }
  return entry.quads.map((q, i) => {
    const [tx, ty] = at(sets[i] ?? fillSet, q);
    const ox = q.q.endsWith('w') ? 0 : half;
    const oy = q.q.startsWith('n') ? 0 : half;
    return { sx: tx * tile + ox, sy: ty * tile + oy, w: half, h: half, dx: ox, dy: oy };
  });
}
