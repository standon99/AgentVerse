// Reference terrain renderer: turns a ground/water grid into draw ops using the
// manifest's terrain data and the autotile table. No dependencies.
//
//   terrainOps(manifest, grid, themeId?) -> [{ file, sx, sy, w, h, x, y }] in draw order
//   grid = { width, height, ground(x, y) -> ground kind id, depth(x, y) -> 0 | 1 | 2+ }
//   Cells outside the grid repeat the nearest edge cell, so the map edge shows no border.
import { maskOf, cellOps, cellHash } from './autotile.mjs';

export function terrainOps(manifest, grid, themeId = 'medieval') {
  const T = manifest.terrain;
  const theme = manifest.themes[themeId];
  const tile = T.tileSize;
  const clampX = (x) => Math.max(0, Math.min(grid.width - 1, x));
  const clampY = (y) => Math.max(0, Math.min(grid.height - 1, y));
  const groundId = (x, y) => theme.ground[grid.ground(clampX(x), clampY(y))] ?? fail(`theme ${themeId} has no art for ground ${grid.ground(clampX(x), clampY(y))}`);
  const G = (x, y) => T.grounds[groundId(x, y)];
  const wet = (x, y) => grid.depth(clampX(x), clampY(y)) >= 1;
  const deep = (x, y) => grid.depth(clampX(x), clampY(y)) >= 2;
  const ops = [];
  const put = (file, o, x, y) => ops.push({ file, sx: o.sx, sy: o.sy, w: o.w, h: o.h, x: x * tile + o.dx, y: y * tile + o.dy });
  const sheet = T.sheet;

  const nextToSand = (x, y) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && !wet(x + dx, y + dy) && G(x + dx, y + dy).set === 'sand') return true;
    return false;
  };
  const isGrassy = (x, y) => G(x, y).set === 'grass';
  // Water cells count as inside every land region, so land never draws an edge
  // toward water: the water tile's own bank does that.
  const inSand = (x, y) => wet(x, y) || G(x, y).set === 'sand' || (isGrassy(x, y) && nextToSand(x, y));
  const inGrass = (x, y) => wet(x, y) || isGrassy(x, y);
  const nearWater = (x, y) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && wet(x + dx, y + dy)) return true;
    return false;
  };
  const inWetSand = (x, y) => wet(x, y) || (G(x, y).set === 'sand' && nearWater(x, y));

  // 1. underlay fills
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
    const fills = T.fills[G(x, y).underlay];
    const f = fills[Math.floor(cellHash(x, y, 3) * fills.length)];
    put(sheet, { sx: f[0] * tile, sy: f[1] * tile, w: tile, h: tile, dx: 0, dy: 0 }, x, y);
  }
  // 2. sand, 2b. wet sand along water, 3. grass
  for (const [region, setId] of [[inSand, 'sand'], [inWetSand, 'wet_sand'], [inGrass, 'grass']]) {
    const set = T.sets[setId];
    for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
      if (wet(x, y) || !region(x, y)) continue;
      for (const o of cellOps(set, maskOf(region, x, y), x, y, tile, 1)) put(sheet, o, x, y);
    }
  }
  // 4. decals (meadow flowers, stone pebbles): deterministic, one per tile at most
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
    if (wet(x, y)) continue;
    const d = G(x, y).decals;
    if (!d || cellHash(x, y, 7) >= d.perTile) continue;
    const file = d.files[Math.floor(cellHash(x, y, 8) * d.files.length)];
    ops.push({ file, decal: true, x: x * tile + Math.floor(cellHash(x, y, 9) * 16), y: y * tile + Math.floor(cellHash(x, y, 10) * 16) });
  }
  // 5. water with per-quadrant bank style, 6. deep water
  const bankFor = (x, y, q) => {
    if (!q) return T.sets[T.waterBanks.grass];
    const dx = q.q.endsWith('w') ? -1 : 1, dy = q.q.startsWith('n') ? -1 : 1;
    // the land cell just outside this quadrant
    const [ox, oy] = q.type === 'v' ? [x + dx, y] : q.type === 'h' ? [x, y + dy] : q.type === 'inner' ? [x + dx, y + dy] : [x, y + dy];
    const g = wet(ox, oy) ? 'grass' : groundId(ox, oy);
    return T.sets[T.waterBanks[g] ?? fail(`no water bank style for ground ${g}`)];
  };
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
    if (!wet(x, y)) continue;
    const mask = maskOf(wet, x, y);
    // water fill first: some bank blobs have transparent centres
    const f = T.sets.water_grass_bank.fills[0];
    put(sheet, { sx: f[0] * tile, sy: f[1] * tile, w: tile, h: tile, dx: 0, dy: 0 }, x, y);
    for (const o of cellOps((q) => bankFor(x, y, q), mask, x, y, tile, 2)) put(sheet, o, x, y);
  }
  const deepRegion = (x, y) => deep(x, y) && maskOf(wet, x, y) === 255;
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width; x++) {
    if (!deepRegion(x, y)) continue;
    for (const o of cellOps(T.sets.deep_water, maskOf(deepRegion, x, y), x, y, tile, 4)) put(sheet, o, x, y);
  }
  return ops;
}

function fail(msg) {
  throw new Error(msg);
}
