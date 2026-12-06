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
  ground: (x, y) => ({ '.': 'grass', '_': 'dirt', ':': 'sand', '^': 'stone', ',': 'meadow', '~': 'grass', '=': 'grass' })[rows[y][x]],
  depth: (x, y) => ({ '~': 1, '=': 2 })[rows[y][x]] ?? 0,
});
const tileAt = (o) => [o.sx >> 5, o.sy >> 5];

test('plain grass map: one underlay and one grass fill per cell', { skip: !has }, () => {
  const ops = terrainOps(m, grid(['...', '...']));
  assert.equal(ops.length, 12);
  assert.ok(ops.every((o) => o.file === m.terrain.sheet));
});

test('a dirt path through grass gives grass edge tiles from the grass blob', { skip: !has }, () => {
  const ops = terrainOps(m, grid(['.....', '.....', '_____', '.....', '.....']));
  const grassBlob = m.terrain.sets.grass.blob;
  // the cell above the path (x=2,y=1) draws the bottom-edge tile of the grass blob
  const above = ops.filter((o) => o.x === 64 && o.y === 32 && o.w === 32);
  assert.ok(above.some((o) => tileAt(o)[0] === grassBlob[0] + 1 && tileAt(o)[1] === grassBlob[1] + 2));
});

test('water picks its bank style from the land beside it', { skip: !has }, () => {
  const ops = terrainOps(m, grid(['.....', '.~~~.', '.~~~.', '.....']));
  const sandOps = terrainOps(m, grid([':::::', ':~~~:', ':~~~:', ':::::']));
  const inBlob = (ops, set) => ops.some((o) => { const [x, y] = tileAt(o); return x >= set.blob[0] && x < set.blob[0] + 3 && y >= set.blob[1] && y < set.blob[1] + 3 && !(x === set.blob[0] + 1 && y === set.blob[1] + 1); });
  assert.ok(inBlob(ops, m.terrain.sets.water_grass_bank));
  assert.ok(!inBlob(ops, m.terrain.sets.water_sand_bank));
  assert.ok(inBlob(sandOps, m.terrain.sets.water_sand_bank));
});

test('deep water only where all neighbours are water', { skip: !has }, () => {
  const deep = m.terrain.sets.deep_water;
  const isDeep = (o) => { const [x, y] = tileAt(o); return y >= deep.blob[1] && y < deep.blob[1] + 3 && x < 5; };
  assert.ok(!terrainOps(m, grid(['...', '.=.', '...'])).some(isDeep));
  assert.ok(terrainOps(m, grid(['.....', '.~~~.', '.~=~.', '.~~~.', '.....'])).some(isDeep));
});

test('meadow and stone add decals; unknown ground fails', { skip: !has }, () => {
  const ops = terrainOps(m, grid([',,,,,,', ',,,,,,', '^^^^^^']));
  assert.ok(ops.some((o) => o.decal));
  assert.throws(() => terrainOps(m, { width: 1, height: 1, ground: () => 'lava', depth: () => 0 }), /no art for ground lava/);
});
