// Corner-aware autotiling for LPC Revised terrain sheets (terrain_<season>.png).
// Layout (tile units, 32px), read off the sheet and the author's demo scenes:
//   grass blob 3x3 at (0,0) with transparent outside; grass inner corners 2x2 at (0,6)
//   grass fills (1,1),(3..5,1..2); dirt fills (3..5,3..4)
//   pond-with-bank blob 3x3 at (0,10) (opaque, grass outside); water inner corners 2x2 at (0,13)
//
// Each region cell is drawn as the author's whole tile when one fits its
// 8-neighbourhood, otherwise it is assembled from 16px quadrants of the
// matching edge / corner / inner-corner / fill tiles.
export const T = 32;
const H = 16;

export const GRASS = { blob: [0, 0], inner: [0, 6], fills: [[1, 1], [3, 1], [4, 1], [5, 1], [3, 2], [4, 2], [5, 2]] };
export const WATER = { blob: [0, 10], inner: [0, 13], fills: [[1, 11]] };
export const DIRT_FILLS = [[3, 3], [4, 3], [5, 3], [3, 4], [4, 4], [5, 4]];

export function hash(x, y, s = 0) {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Weighted pick of fill variants: the plain tile most of the time, so the
// patterned variants read as variation rather than noise.
function pickFill(spec, c, r) {
  const fl = spec.fills;
  if (fl.length === 1) return fl[0];
  const h = hash(c, r, 7);
  return h < 0.55 ? fl[0] : fl[1 + Math.floor(hash(c, r, 9) * (fl.length - 1))];
}

// Returns a list of draw ops {sx,sy,w,h,dx,dy} (in pixels) for one region cell.
export function cellOps(spec, inRegion, c, r) {
  const [bx, by] = spec.blob;
  const [ix, iy] = spec.inner;
  const quads = [];
  for (const dy of [-1, 1])
    for (const dx of [-1, 1]) {
      const h = inRegion(c + dx, r);
      const v = inRegion(c, r + dy);
      const d = inRegion(c + dx, r + dy);
      let src = null; // [tileX, tileY] or null for fill
      if (h && v && d) src = null;
      else if (h && v && !d) src = [ix + (dx < 0 ? 1 : 0), iy + (dy < 0 ? 1 : 0)];
      else if (!h && v) src = [bx + 1 + dx, by + 1];
      else if (h && !v) src = [bx + 1, by + 1 + dy];
      else src = [bx + 1 + dx, by + 1 + dy];
      quads.push({ dx, dy, src });
    }
  const fill = pickFill(spec, c, r);
  const real = quads.filter((q) => q.src);
  if (!real.length) return [{ sx: fill[0] * T, sy: fill[1] * T, w: T, h: T, dx: 0, dy: 0 }];
  // Prefer one of the author's whole tiles whose four quadrant types match.
  const want = quads.map((q) => quadType(spec, q.src, q.dx, q.dy));
  for (const t of wholeTiles(spec)) {
    if (quads.every((q, i) => quadType(spec, t, q.dx, q.dy) === want[i]))
      return [{ sx: t[0] * T, sy: t[1] * T, w: T, h: T, dx: 0, dy: 0 }];
  }
  return quads.map((q) => {
    const t = q.src || fill;
    const ox = q.dx < 0 ? 0 : H;
    const oy = q.dy < 0 ? 0 : H;
    return { sx: t[0] * T + ox, sy: t[1] * T + oy, w: H, h: H, dx: ox, dy: oy };
  });
}

// What a tile's quadrant (dx,dy) depicts: fill, inner corner, vertical edge,
// horizontal edge or outer corner. `tile` null means a fill quadrant.
function quadType(spec, tile, dx, dy) {
  if (!tile) return 'fill';
  const [bx, by] = spec.blob;
  const [ix, iy] = spec.inner;
  const lx = tile[0] - bx;
  const ly = tile[1] - by;
  if (lx >= 0 && lx <= 2 && ly >= 0 && ly <= 2) {
    const hIn = lx === 1 || (lx === 0 && dx > 0) || (lx === 2 && dx < 0);
    const vIn = ly === 1 || (ly === 0 && dy > 0) || (ly === 2 && dy < 0);
    return hIn && vIn ? 'fill' : !hIn && vIn ? 'v' : hIn && !vIn ? 'h' : 'outer';
  }
  const holeDx = tile[0] - ix === 1 ? -1 : 1;
  const holeDy = tile[1] - iy === 1 ? -1 : 1;
  return dx === holeDx && dy === holeDy ? 'inner' : 'fill';
}

function wholeTiles(spec) {
  const [bx, by] = spec.blob;
  const [ix, iy] = spec.inner;
  const out = [];
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) if (x !== 1 || y !== 1) out.push([bx + x, by + y]);
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) out.push([ix + x, iy + y]);
  return out;
}

// Paint a region with a spec onto img.
export function paintRegion(img, sheet, spec, inRegion, cols, rows) {
  for (let r = -1; r <= rows; r++)
    for (let c = -1; c <= cols; c++) {
      if (!inRegion(c, r)) continue;
      for (const op of cellOps(spec, inRegion, c, r))
        img.draw(sheet, op.sx, op.sy, op.w, op.h, c * T + op.dx, r * T + op.dy);
    }
}

export function paintFill(img, sheet, fills, cols, rows, seed = 3) {
  for (let r = -1; r <= rows; r++)
    for (let c = -1; c <= cols; c++) {
      const f = fills[Math.floor(hash(c, r, seed) * fills.length)];
      img.draw(sheet, f[0] * T, f[1] * T, T, T, c * T, r * T);
    }
}
