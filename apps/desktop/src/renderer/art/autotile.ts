import type { TerrainSet } from './manifest.js';

/**
 * LPC terrain tiling helpers, ported from tools/asset-pipeline/runtime/autotile.mjs (tests compare
 * the two): neighbour masks, the per-cell variant hash, and the corner-based tiling below.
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

// ---------------------------------------------------------------------------------------------
// Corner-based ("dual grid") tiling, which the renderer uses. Ported from the same reference file.
//
// The cell-based scheme above draws a region's edge inside its own cells, so a region one cell
// wide (a stream, a lone sand tile) is all edge and no middle. LPC terrain art is made for
// corner-based terrain: tiles sit on a grid offset by half a tile, each tile's four corners are
// the centres of four map cells, and the tile is chosen by which corners are in the region. The
// boundary then falls between cell centres, half on each side, so a one-cell stream is a ribbon
// of water with a thin bank, and a single cell is a small rounded patch.
//
// Display tile (i, j) has corners NW = cell (i-1, j-1), NE = (i, j-1), SW = (i-1, j), SE = (i, j)
// and is drawn with its top-left at pixel (i*tile - tile/2, j*tile - tile/2).

export const C_NW = 8;
export const C_NE = 4;
export const C_SW = 2;
export const C_SE = 1;

export type Quarter = 'nw' | 'ne' | 'sw' | 'se';
const QUARTERS: readonly Quarter[] = ['nw', 'ne', 'sw', 'se'];

interface TileSource {
  readonly from: 'blob' | 'inner' | 'fill';
  readonly x?: number;
  readonly y?: number;
}

/** The set's own tiles cover 14 of the 16 corner cases. */
const DUAL_WHOLE: Readonly<Record<number, TileSource>> = {
  15: { from: 'fill' },
  1: { from: 'blob', x: 0, y: 0 },
  3: { from: 'blob', x: 1, y: 0 },
  2: { from: 'blob', x: 2, y: 0 },
  5: { from: 'blob', x: 0, y: 1 },
  10: { from: 'blob', x: 2, y: 1 },
  4: { from: 'blob', x: 0, y: 2 },
  12: { from: 'blob', x: 1, y: 2 },
  8: { from: 'blob', x: 2, y: 2 },
  14: { from: 'inner', x: 0, y: 0 },
  13: { from: 'inner', x: 1, y: 0 },
  11: { from: 'inner', x: 0, y: 1 },
  7: { from: 'inner', x: 1, y: 1 },
};

/**
 * Diagonal pairs ("saddles"), connected: each half from the concave tile whose notch is on that
 * side, so the two cells join (a stream stepping diagonally stays one stream).
 */
const DUAL_DIAGONAL: Readonly<Record<number, Readonly<Record<Quarter, number>>>> = {
  9: { nw: 11, ne: 11, sw: 13, se: 13 },
  6: { nw: 7, ne: 7, sw: 14, se: 14 },
};

/**
 * Saddles kept apart: the two convex corner tiles drawn whole, one over the other, so whatever
 * is underneath joins instead. Needs a set with a transparent outside (grass).
 */
const DUAL_SEPARATE: Readonly<Record<number, readonly [number, number]>> = { 9: [8, 1], 6: [4, 2] };

export type Saddles = 'connect' | 'separate';

export function cornerMask(inRegion: (x: number, y: number) => boolean, i: number, j: number): number {
  return (inRegion(i - 1, j - 1) ? C_NW : 0) | (inRegion(i, j - 1) ? C_NE : 0) | (inRegion(i - 1, j) ? C_SW : 0) | (inRegion(i, j) ? C_SE : 0);
}

/** The cell at one corner of display tile (i, j). */
export function quarterCell(q: Quarter, i: number, j: number): readonly [number, number] {
  return [q.endsWith('w') ? i - 1 : i, q.startsWith('n') ? j - 1 : j];
}


/** Draw operations for display tile (i, j) of one region, offsets relative to the tile's top-left. */
export function dualOps(set: TerrainSet, mask: number, i: number, j: number, tile: number, salt: number, saddles: Saddles = 'connect'): CellOp[] {
  const separate = DUAL_SEPARATE[mask];
  if (saddles === 'separate' && separate) {
    return separate.flatMap((part) => dualOps(set, part, i, j, tile, salt));
  }
  if (mask === 0) return [];
  const at = (source: TileSource): readonly [number, number] => {
    if (source.from === 'fill') return pickFill(set, i, j, salt);
    const origin = source.from === 'blob' ? set.blob : set.inner;
    return [origin[0] + (source.x ?? 0), origin[1] + (source.y ?? 0)];
  };
  const whole = DUAL_WHOLE[mask];
  if (whole) {
    const [tx, ty] = at(whole);
    return [{ sx: tx * tile, sy: ty * tile, w: tile, h: tile, dx: 0, dy: 0 }];
  }
  const diagonal = DUAL_DIAGONAL[mask];
  if (!diagonal) return [];
  const half = tile / 2;
  return QUARTERS.map((q) => {
    const source = DUAL_WHOLE[diagonal[q]] as TileSource;
    const [tx, ty] = at(source);
    const ox = q.endsWith('w') ? 0 : half;
    const oy = q.startsWith('n') ? 0 : half;
    return { sx: tx * tile + ox, sy: ty * tile + oy, w: half, h: half, dx: ox, dy: oy };
  });
}
