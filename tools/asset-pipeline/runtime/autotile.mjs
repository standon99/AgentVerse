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
