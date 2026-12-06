// Reference autotiler for LPC-style "blob + inner corner" terrain sets.
// Plain JavaScript, no dependencies.
//
// A set is { blob: [bx, by], inner: [ix, iy], fills: [[x, y], ...] } in tile
// units of the sheet:
//   blob  = 3x3 tiles: outer corners, edges, centre of a region
//   inner = 2x2 tiles whose shared corner is a notch (concave corner)
//   fills = interior variants
//
// A cell's neighbour mask has a bit per neighbour that is in the same region:
export const N = 1, NE = 2, E = 4, SE = 8, S = 16, SW = 32, W = 64, NW = 128;
//
// Each cell is drawn as four 16px quadrants. Quadrant (dx, dy) with dx, dy in
// {-1, +1} looks at its horizontal neighbour h, vertical neighbour v and diagonal d:
//   h & v & d  -> 'fill'   interior
//   h & v & !d -> 'inner'  concave corner: from inner tile whose shared corner faces (dx, dy)
//   !h & v     -> 'v'      vertical edge:  blob tile (1+dx, 1)
//   h & !v     -> 'h'      horizontal edge: blob tile (1, 1+dy)
//   !h & !v    -> 'outer'  convex corner:  blob tile (1+dx, 1+dy)
// If one of the set's own 13 tiles has exactly these four quadrant types, the
// whole tile is drawn (the author's art, no seams); otherwise quadrants are
// taken from the tiles named above and the fill for interior quadrants.

const QUADS = [
  { q: 'nw', dx: -1, dy: -1 }, { q: 'ne', dx: 1, dy: -1 },
  { q: 'sw', dx: -1, dy: 1 }, { q: 'se', dx: 1, dy: 1 },
];
const bit = (dx, dy) => ({ '0,-1': N, '1,-1': NE, '1,0': E, '1,1': SE, '0,1': S, '-1,1': SW, '-1,0': W, '-1,-1': NW })[`${dx},${dy}`];

export function maskOf(inRegion, x, y) {
  let m = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && inRegion(x + dx, y + dy)) m |= bit(dx, dy);
  return m;
}

function quadType(mask, dx, dy) {
  const h = !!(mask & bit(dx, 0)), v = !!(mask & bit(0, dy)), d = !!(mask & bit(dx, dy));
  if (h && v) return d ? 'fill' : 'inner';
  if (!h && v) return 'v';
  if (h && !v) return 'h';
  return 'outer';
}

// Source tile (relative to the set's blob or inner origin) for a quadrant type.
function quadSource(type, dx, dy) {
  switch (type) {
    case 'fill': return { from: 'fill' };
    case 'inner': return { from: 'inner', x: dx < 0 ? 1 : 0, y: dy < 0 ? 1 : 0 };
    case 'v': return { from: 'blob', x: 1 + dx, y: 1 };
    case 'h': return { from: 'blob', x: 1, y: 1 + dy };
    default: return { from: 'blob', x: 1 + dx, y: 1 + dy };
  }
}

// Quadrant types of the set's own whole tiles, to find exact matches.
function tileQuadTypes(from, x, y) {
  return QUADS.map(({ dx, dy }) => {
    if (from === 'inner') {
      const hx = x === 1 ? -1 : 1, hy = y === 1 ? -1 : 1;
      return dx === hx && dy === hy ? 'inner' : 'fill';
    }
    const hIn = x === 1 || (x === 0 && dx > 0) || (x === 2 && dx < 0);
    const vIn = y === 1 || (y === 0 && dy > 0) || (y === 2 && dy < 0);
    return hIn && vIn ? 'fill' : !hIn && vIn ? 'v' : hIn && !vIn ? 'h' : 'outer';
  });
}
const WHOLE = [];
for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) if (x !== 1 || y !== 1) WHOLE.push({ from: 'blob', x, y, types: tileQuadTypes('blob', x, y) });
for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) WHOLE.push({ from: 'inner', x, y, types: tileQuadTypes('inner', x, y) });

export function resolveMask(mask) {
  const types = QUADS.map(({ dx, dy }) => quadType(mask, dx, dy));
  const w = types.every((t) => t === 'fill') ? { from: 'fill' } : WHOLE.find((t) => t.types.every((tt, i) => tt === types[i]));
  return {
    ...(w ? { whole: w.from === 'fill' ? { from: 'fill' } : { from: w.from, x: w.x, y: w.y } } : {}),
    quads: QUADS.map(({ q, dx, dy }, i) => ({ q, type: types[i], ...quadSource(types[i], dx, dy) })),
  };
}

// 256 entries, one per mask. Store it in the manifest so a port can look up instead of compute.
export const AUTOTILE_TABLE = Array.from({ length: 256 }, (_, m) => resolveMask(m));

export function describeTable() {
  return {
    bits: { N, NE, E, SE, S, SW, W, NW },
    quadrantOrder: QUADS.map((q) => q.q),
    entry: '{ whole?: {from: "blob"|"inner"|"fill", x, y}, quads: [{q, type, from, x?, y?}] } - x,y relative to the set origin',
    types: { fill: 'interior', inner: 'concave corner', v: 'vertical edge', h: 'horizontal edge', outer: 'convex corner' },
  };
}

// Deterministic per-cell choice in [0,1).
export function cellHash(x, y, salt = 0) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(salt, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function pickFill(set, x, y, salt = 0) {
  const w = set.fillWeights || set.fills.map(() => 1);
  const total = w.reduce((a, b) => a + b, 0);
  let r = cellHash(x, y, salt) * total;
  for (let i = 0; i < set.fills.length; i++) { r -= w[i]; if (r < 0) return set.fills[i]; }
  return set.fills[set.fills.length - 1];
}

// Draw ops (sheet pixel rects -> cell pixel offsets) for one cell.
// setFor(quadrant) may return a different set per quadrant (water bank styles);
// all sets must share the blob/inner layout. Whole tiles are used only when
// every non-fill quadrant uses the same set.
export function cellOps(setOrFn, mask, x, y, tile = 32, salt = 0) {
  const r = AUTOTILE_TABLE[mask];
  const setFor = typeof setOrFn === 'function' ? setOrFn : () => setOrFn;
  const sets = r.quads.map((q) => (q.type === 'fill' ? null : setFor(q)));
  const nonFill = sets.filter(Boolean);
  const fillSet = nonFill[0] || setFor(null);
  const fill = pickFill(fillSet, x, y, salt);
  const half = tile / 2;
  const at = (set, src) => (src.from === 'fill' ? fill : src.from === 'blob' ? [set.blob[0] + src.x, set.blob[1] + src.y] : [set.inner[0] + src.x, set.inner[1] + src.y]);
  if (r.whole && nonFill.every((s) => s === nonFill[0])) {
    const [tx, ty] = at(nonFill[0] || fillSet, r.whole);
    return [{ sx: tx * tile, sy: ty * tile, w: tile, h: tile, dx: 0, dy: 0 }];
  }
  return r.quads.map((q, i) => {
    const [tx, ty] = at(sets[i] || fillSet, q);
    const ox = q.q.endsWith('w') ? 0 : half, oy = q.q.startsWith('n') ? 0 : half;
    return { sx: tx * tile + ox, sy: ty * tile + oy, w: half, h: half, dx: ox, dy: oy };
  });
}

// ---------------------------------------------------------------------------
// Corner-based ("dual grid") tiling: what the renderer uses.
//
// The cell-based scheme above draws a region's edge INSIDE the region's own cells, so a region
// one cell wide (a stream, a single sand tile) is all edge and no middle. LPC terrain art is
// made for corner-based terrain instead: tiles sit on a grid offset by half a tile, each tile's
// four corners are the centres of four map cells, and the tile is chosen by which of those
// corners are in the region (16 cases). The boundary then falls between cell centres, half on
// each side, so a one-cell stream is a narrow ribbon of water with a thin bank on each side, and
// a single cell is a small rounded patch.
//
// Corner bits of a display tile:
export const C_NW = 8, C_NE = 4, C_SW = 2, C_SE = 1;
// Display tile (i, j) has corners NW = cell (i-1, j-1), NE = (i, j-1), SW = (i-1, j), SE = (i, j)
// and is drawn with its top-left at pixel (i*tile - tile/2, j*tile - tile/2).
//
// The set's own tiles cover 14 of the 16 cases (blob = convex corners and edges, inner = concave
// corners, fill = all in). The two diagonal cases are built from halves of two concave tiles,
// which keeps the two cells connected: a stream that steps diagonally stays one stream.
const DUAL_WHOLE = {
  15: { from: 'fill' },
  1: { from: 'blob', x: 0, y: 0 }, 3: { from: 'blob', x: 1, y: 0 }, 2: { from: 'blob', x: 2, y: 0 },
  5: { from: 'blob', x: 0, y: 1 }, 10: { from: 'blob', x: 2, y: 1 },
  4: { from: 'blob', x: 0, y: 2 }, 12: { from: 'blob', x: 1, y: 2 }, 8: { from: 'blob', x: 2, y: 2 },
  14: { from: 'inner', x: 0, y: 0 }, 13: { from: 'inner', x: 1, y: 0 }, 11: { from: 'inner', x: 0, y: 1 }, 7: { from: 'inner', x: 1, y: 1 },
};
const DUAL_QUADS = ['nw', 'ne', 'sw', 'se'];
const QUAD_BIT = { nw: C_NW, ne: C_NE, sw: C_SW, se: C_SE };
// Diagonal pairs ("saddles") can be drawn two ways. Connected: each half is taken from the
// concave tile whose notch is on that side (a notch stays well inside its quarter, so the halves
// meet cleanly), and the two cells join. Separate: the two convex corner tiles drawn whole, one
// over the other, so the cells stay apart and whatever is drawn underneath joins instead. That
// needs a set whose outside is transparent; it is used for grass, which is drawn over the water
// and sand so that they stay connected through a diagonal step.
const DUAL_SEPARATE = { 9: [8, 1], 6: [4, 2] };
const DUAL_DIAGONAL = {
  9: { nw: 11, ne: 11, sw: 13, se: 13 }, // NW + SE in: notches at NE (from 11) and SW (from 13)
  6: { nw: 7, ne: 7, sw: 14, se: 14 }, // NE + SW in: notches at NW (from 7) and SE (from 14)
};

export function cornerMask(inRegion, i, j) {
  return (inRegion(i - 1, j - 1) ? C_NW : 0) | (inRegion(i, j - 1) ? C_NE : 0) | (inRegion(i - 1, j) ? C_SW : 0) | (inRegion(i, j) ? C_SE : 0);
}

// The corner cell a quarter of display tile (i, j) belongs to.
export function quarterCell(q, i, j) {
  return [q.endsWith('w') ? i - 1 : i, q.startsWith('n') ? j - 1 : j];
}

// 16 entries per saddle style, one per corner mask: { whole } or { quads: { nw: whole, ... } }
// (null for mask 0).
export const DUAL_TABLE = Array.from({ length: 16 }, (_, m) => {
  if (m === 0) return null;
  if (DUAL_WHOLE[m]) return { whole: DUAL_WHOLE[m] };
  const d = DUAL_DIAGONAL[m];
  return { quads: Object.fromEntries(DUAL_QUADS.map((q) => [q, DUAL_WHOLE[d[q]]])) };
});

// Draw ops for display tile (i, j) of one region; `saddles` is 'connect' or 'separate' (above). setFor(quarter) may give a different set per
// quarter ('nw', 'ne', 'sw', 'se'; null for the fill), as water banks do; all sets share the
// layout. A whole tile is drawn when every quarter uses the same set and the case has one.
// Offsets dx, dy are relative to the display tile's top-left.
export function dualOps(setOrFn, mask, i, j, tile = 32, salt = 0, saddles = 'connect') {
  if (saddles === 'separate' && DUAL_SEPARATE[mask]) {
    return DUAL_SEPARATE[mask].flatMap((part) => dualOps(setOrFn, part, i, j, tile, salt));
  }
  const entry = DUAL_TABLE[mask];
  if (!entry) return [];
  const setFor = typeof setOrFn === 'function' ? setOrFn : () => setOrFn;
  const half = tile / 2;
  const at = (set, src) => (src.from === 'fill' ? pickFill(set, i, j, salt) : src.from === 'blob' ? [set.blob[0] + src.x, set.blob[1] + src.y] : [set.inner[0] + src.x, set.inner[1] + src.y]);
  if (mask === 15) {
    const [tx, ty] = at(setFor(null), entry.whole);
    return [{ sx: tx * tile, sy: ty * tile, w: tile, h: tile, dx: 0, dy: 0 }];
  }
  const sets = DUAL_QUADS.map((q) => setFor(q));
  if (entry.whole && sets.every((s) => s === sets[0])) {
    const [tx, ty] = at(sets[0], entry.whole);
    return [{ sx: tx * tile, sy: ty * tile, w: tile, h: tile, dx: 0, dy: 0 }];
  }
  return DUAL_QUADS.map((q, k) => {
    const [tx, ty] = at(sets[k], entry.whole ?? entry.quads[q]);
    const ox = q.endsWith('w') ? 0 : half, oy = q.startsWith('n') ? 0 : half;
    return { sx: tx * tile + ox, sy: ty * tile + oy, w: half, h: half, dx: ox, dy: oy };
  });
}

export { QUAD_BIT };
