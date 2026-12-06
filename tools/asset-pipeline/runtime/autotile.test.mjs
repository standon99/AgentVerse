// node --test runtime/
import test from 'node:test';
import assert from 'node:assert/strict';
import { AUTOTILE_TABLE, resolveMask, maskOf, cellOps, N, NE, E, SE, S, SW, W, NW } from './autotile.mjs';

const ALL = 255;
const set = { blob: [0, 10], inner: [0, 13], fills: [[1, 11]] };

test('table has one entry per mask', () => {
  assert.equal(AUTOTILE_TABLE.length, 256);
});

test('fully surrounded cell is a fill', () => {
  assert.deepEqual(resolveMask(ALL).whole, { from: 'fill' });
  assert.deepEqual(cellOps(set, ALL, 3, 4), [{ sx: 32, sy: 352, w: 32, h: 32, dx: 0, dy: 0 }]);
});

test('edges and outer corners use the whole blob tile', () => {
  const top = ALL & ~(N | NE | NW);
  assert.deepEqual(resolveMask(top).whole, { from: 'blob', x: 1, y: 0 });
  const bottom = ALL & ~(S | SE | SW);
  assert.deepEqual(resolveMask(bottom).whole, { from: 'blob', x: 1, y: 2 });
  const left = ALL & ~(W | NW | SW);
  assert.deepEqual(resolveMask(left).whole, { from: 'blob', x: 0, y: 1 });
  const nwCorner = E | SE | S;
  assert.deepEqual(resolveMask(nwCorner).whole, { from: 'blob', x: 0, y: 0 });
  const seCorner = N | NW | W;
  assert.deepEqual(resolveMask(seCorner).whole, { from: 'blob', x: 2, y: 2 });
});

test('a missing diagonal is a concave corner from the inner block', () => {
  // notch at north-east: inner tile whose shared corner (hole) is its NE corner = inner (0,1)
  assert.deepEqual(resolveMask(ALL & ~NE).whole, { from: 'inner', x: 0, y: 1 });
  assert.deepEqual(resolveMask(ALL & ~SW).whole, { from: 'inner', x: 1, y: 0 });
});

test('combinations with no whole tile fall back to four quadrants', () => {
  const r = resolveMask(0); // isolated cell: four convex corners
  assert.equal(r.whole, undefined);
  assert.deepEqual(r.quads.map((q) => q.type), ['outer', 'outer', 'outer', 'outer']);
  const ops = cellOps(set, 0, 0, 0);
  assert.equal(ops.length, 4);
  assert.deepEqual(ops.map((o) => [o.sx, o.sy, o.dx, o.dy]), [[0, 320, 0, 0], [80, 320, 16, 0], [0, 400, 0, 16], [80, 400, 16, 16]]);
  // one-tile-wide horizontal strip: top and bottom edges together
  const strip = resolveMask(E | W);
  assert.equal(strip.whole, undefined);
  assert.deepEqual(strip.quads.map((q) => q.type), ['h', 'h', 'h', 'h']);
});

test('every mask yields drawable ops', () => {
  for (let m = 0; m < 256; m++) {
    const ops = cellOps(set, m, 1, 1);
    assert.ok(ops.length === 1 || ops.length === 4);
    for (const o of ops) assert.ok(o.sx >= 0 && o.sy >= 0);
  }
});

test('maskOf reads the 8 neighbours', () => {
  const inR = (x, y) => x >= 0 && y >= 0;
  assert.equal(maskOf(inR, 0, 0), E | SE | S);
  assert.equal(maskOf(inR, 5, 5), ALL);
});

test('per-quadrant sets only merge into a whole tile when they agree', () => {
  const a = { ...set }, b = { blob: [6, 10], inner: [6, 13], fills: [[1, 11]] };
  const top = ALL & ~(N | NE | NW);
  assert.equal(cellOps(() => a, top, 0, 0).length, 1);
  const mixed = cellOps((q) => (q && q.q === 'nw' ? b : a), top, 0, 0);
  assert.equal(mixed.length, 4);
  assert.equal(mixed[0].sx, 7 * 32); // nw from set b's top edge tile (blob x+1)
});
