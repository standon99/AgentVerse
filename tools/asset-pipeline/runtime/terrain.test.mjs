// node --test runtime/  (needs assets/manifest.json; skipped without it)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { terrainOps } from './terrain.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const manifestFile = path.join(here, '..', '..', '..', 'assets', 'manifest.json');
const has = fs.existsSync(manifestFile);
const m = has ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : null;
const grid = (rows) => ({
  width: rows[0].length, height: rows.length,
  ground: (x, y) => ({ '.': 'grass', '_': 'dirt', ':': 'sand', '^': 'stone', ',': 'meadow', '~': 'grass', '=': 'grass', 's': 'sand', 'r': 'road', 't': 'tilled_soil' })[rows[y][x]],
  depth: (x, y) => ({ '~': 1, '=': 2, 's': 1 })[rows[y][x]] ?? 0,
});
const tileAt = (o) => [o.sx >> 5, o.sy >> 5];
const inSet = (o, set, w = 3, h = 3) => { const [x, y] = tileAt(o); return x >= set.blob[0] && x < set.blob[0] + w && y >= set.blob[1] && y < set.blob[1] + h; };
const isFill = (o, set) => set.fills.some(([x, y]) => tileAt(o)[0] === x && tileAt(o)[1] === y);

test('plain grass map: an underlay per cell and a whole grass fill per corner tile', { skip: !has }, () => {
  const ops = terrainOps(m, grid(['...', '...'])).filter((op) => !op.decal);
  // 6 cells, (3+1) x (2+1) corner tiles
  assert.equal(ops.length, 6 + 12);
  assert.ok(ops.every((o) => o.file === m.terrain.sheet && o.w === 32));
  assert.ok(ops.slice(6).every((o) => isFill(o, m.terrain.sets.grass)));
});

test('corner tiles sit half a tile up and left of their cell', { skip: !has }, () => {
  const ops = terrainOps(m, grid(['..', '..']));
  const corners = ops.filter((op) => !op.decal).slice(4);
  assert.deepEqual(corners.map((o) => [o.x, o.y]).slice(0, 3), [[-16, -16], [16, -16], [48, -16]]);
});

test('a one-cell stream is mostly water: its cell is covered by water tiles, with banks only at the sides', { skip: !has }, () => {
  const ops = terrainOps(m, grid(['.....', '.....', '~~~~~', '.....', '.....']));
  const bank = m.terrain.sets.water_grass_bank;
  // Corner tiles of the stream's row: top edge pieces above (blob row 0), bottom edge pieces below (blob row 2).
  const water = ops.filter((o) => inSet(o, bank));
  const tops = water.filter((o) => o.y === 2 * 32 - 16).map((o) => tileAt(o)[1] - bank.blob[1]);
  const bottoms = water.filter((o) => o.y === 3 * 32 - 16).map((o) => tileAt(o)[1] - bank.blob[1]);
  assert.ok(tops.length >= 5 && tops.every((r) => r === 0));
  assert.ok(bottoms.length >= 5 && bottoms.every((r) => r === 2));
});

test('a diagonal stream stays connected: the saddle tile is built from concave pieces', { skip: !has }, () => {
  const ops = terrainOps(m, grid(['~....', '.~...', '..~..', '...~.', '....~']));
  const bank = m.terrain.sets.water_grass_bank;
  const inner = ops.filter((o) => { const [x, y] = tileAt(o); return o.w === 16 && x >= bank.inner[0] && x < bank.inner[0] + 2 && y >= bank.inner[1] && y < bank.inner[1] + 2; });
  assert.ok(inner.length >= 8);
});

test('a single water cell is a small pond of four convex corners', { skip: !has }, () => {
  const ops = terrainOps(m, grid(['...', '.~.', '...']));
  const bank = m.terrain.sets.water_grass_bank;
  const corners = ops.filter((o) => inSet(o, bank)).map((o) => tileAt(o).map((v, k) => v - bank.blob[k]).join(','));
  assert.deepEqual(corners.sort(), ['0,0', '0,2', '2,0', '2,2']);
});

test('water takes one bank style per tile: sand wherever sand touches it', { skip: !has }, () => {
  // Bank pieces, not the open-water fill (all styles share one water colour in the middle).
  const edge = (o, set) => inSet(o, set) && !isFill(o, set);
  const grassy = terrainOps(m, grid(['.....', '.~~~.', '.~~~.', '.....']));
  const sandy = terrainOps(m, grid([':::::', ':~~~:', ':~~~:', ':::::']));
  const mixed = terrainOps(m, grid(['..:::', '.~~~:', '.~~~:', '..:::']));
  assert.ok(grassy.some((o) => edge(o, m.terrain.sets.water_grass_bank)) && !grassy.some((o) => edge(o, m.terrain.sets.water_sand_bank)));
  assert.ok(sandy.some((o) => edge(o, m.terrain.sets.water_sand_bank)) && !sandy.some((o) => edge(o, m.terrain.sets.water_grass_bank)));
  // No quarter-tile mixing of bank styles inside one tile.
  const bankSets = [m.terrain.sets.water_grass_bank, m.terrain.sets.water_sand_bank, m.terrain.sets.water_dirt_bank];
  const byTile = new Map();
  for (const o of mixed) {
    const k = bankSets.findIndex((s) => inSet(o, s) || (o.w === 16 && tileAt(o)[0] >= s.inner[0] && tileAt(o)[0] < s.inner[0] + 2 && tileAt(o)[1] >= s.inner[1] && tileAt(o)[1] < s.inner[1] + 2));
    if (k < 0 || o.w === 32) continue;
    const key = `${o.x - (o.x % 32)},${o.y - (o.y % 32)}`;
    byTile.set(key, (byTile.get(key) ?? new Set()).add(k));
  }
  assert.ok([...byTile.values()].every((s) => s.size === 1));
});

test('deep water only where all neighbours are water', { skip: !has }, () => {
  const deep = m.terrain.sets.deep_water;
  const isDeep = (o) => inSet(o, deep, 5, 3);
  assert.ok(!terrainOps(m, grid(['...', '.=.', '...'])).some(isDeep));
  assert.ok(terrainOps(m, grid(['.....', '.~~~.', '.~=~.', '.~~~.', '.....'])).some(isDeep));
});

test('a rect gives the cells inside it and the corner tiles touching it', { skip: !has }, () => {
  const g = grid(['....', '.~:.', '....']);
  const part = terrainOps(m, g, 'medieval', { x0: 1, y0: 1, x1: 3, y1: 2 });
  const underlays = part.filter((o) => o.x % 32 === 0 && o.y % 32 === 0);
  assert.equal(underlays.length >= 2, true);
  const cornerXs = new Set(part.filter((o) => (o.x + 16) % 32 === 0).map((o) => o.x));
  assert.deepEqual([...cornerXs].sort((a, b) => a - b), [16, 48, 80]);
});

test('meadow and stone add decals away from water; unknown ground fails', { skip: !has }, () => {
  const ops = terrainOps(m, grid([',,,,,,', ',,,,,,', '^^^^^^']));
  assert.ok(ops.some((o) => o.decal));
  assert.ok(!terrainOps(m, grid([',,,', ',~,', ',,,'])).some((o) => o.decal));
  assert.throws(() => terrainOps(m, { width: 1, height: 1, ground: () => 'lava', depth: () => 0 }), /no art for ground lava/);
});

test('a one-cell road is drawn from the road sheet over the grass, full width', { skip: !has }, () => {
  const ops = terrainOps(m, grid(['..r..', '..r..', '..r..']));
  const road = m.terrain.sets.road.sheet, grassAt = ops.findIndex((o) => o.file === m.terrain.sheet && o.y < 0);
  const roadOps = ops.filter((o) => o.file === road);
  assert.ok(roadOps.length > 0);
  assert.ok(ops.findIndex((o) => o.file === road) > grassAt, 'road after grass');
  // the middle row's two corner tiles around the road cell are its vertical edges (masks 5 and 10)
  const mid = roadOps.filter((o) => o.y === 16);
  assert.deepEqual(mid.map((o) => [o.x, o.sx / 32, o.sy / 32]).sort((a, b) => a[0] - b[0]), [[48, 0, 1], [80, 2, 1]]);
});

test('road beside water stops at the bank; tilled soil comes after grass', { skip: !has }, () => {
  const ops = terrainOps(m, grid(['rr~..', 'rr~tt', 'rr~tt']));
  const road = m.terrain.sets.road.sheet, tilled = m.terrain.sets.tilled_soil.sheet;
  assert.ok(!ops.some((o) => o.file === road && o.x >= 80));
  const isGrassTile = (o) => o.file === m.terrain.sheet && (o.x + 16) % 32 === 0 && o.sx < 96 && (o.sy < 96 || (o.sy >= 192 && o.sy < 256));
  const lastGrass = ops.map(isGrassTile).lastIndexOf(true);
  assert.ok(lastGrass >= 0 && ops.findIndex((o) => o.file === tilled) > lastGrass);
  assert.ok(ops.some((o) => o.file === tilled));
});
