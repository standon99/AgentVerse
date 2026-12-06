// Reference terrain renderer: turns a ground/water grid into draw ops using the
// manifest's terrain data. No dependencies.
//
//   terrainOps(manifest, grid, themeId?, rect?) -> [{ file, sx, sy, w, h, x, y }] in draw order
//   grid = { width, height, ground(x, y) -> ground kind id, depth(x, y) -> 0 | 1 | 2+ }
//   rect = { x0, y0, x1, y1 } cells to draw (default: the whole map); see below.
//   Cells outside the grid repeat the nearest edge cell, so the map edge shows no border.
//
// Layers are drawn with corner-based ("dual grid") tiles, see autotile.mjs: display tile (i, j)
// sits on the corners of cells (i-1..i, j-1..j), half a tile up and left of cell (i, j). So
// region boundaries fall between cell centres and any shape works, one-cell streams and single
// patches included. The underlay and decals stay per cell.
//
// Layer order: 1 dirt underlay, 2 sand, 3 wet sand by water, 4 water with banks,
// 5 deep water, 6 grass, 6a road, 6b tilled soil, 7 decals, 8 detail. A set may name its own `sheet`; otherwise
// it is on terrain.sheet. Grass comes after the water because it is the one set whose outside is
// transparent: drawn last, its blades overhang the bank, and where grass and water meet on a
// diagonal the grass stays apart so the water stays connected.
//
// For a rect, the per-cell ops of cells x0 <= x < x1, y0 <= y < y1 are produced, and the corner
// tiles i in [x0, x1], j in [y0, y1]: everything that touches the rect's pixels, some of it
// reaching half a tile outside (callers redrawing part of a map clip to the rect). For the whole
// map that is every corner tile from (0, 0) to (width, height).
import { cellHash, cornerMask, dualOps, quarterCell } from './autotile.mjs';

// Which bank style wins when a water tile touches several grounds (see layer 4).
const BANK_PRIORITY = ['water_sand_bank', 'water_dirt_bank', 'water_grass_bank'];

export function terrainOps(manifest, grid, themeId = 'medieval', rect = { x0: 0, y0: 0, x1: grid.width, y1: grid.height }) {
  const T = manifest.terrain;
  const theme = manifest.themes[themeId];
  const tile = T.tileSize;
  const half = tile / 2;
  const clampX = (x) => Math.max(0, Math.min(grid.width - 1, x));
  const clampY = (y) => Math.max(0, Math.min(grid.height - 1, y));
  const groundId = (x, y) => theme.ground[grid.ground(clampX(x), clampY(y))] ?? fail(`theme ${themeId} has no art for ground ${grid.ground(clampX(x), clampY(y))}`);
  const G = (x, y) => T.grounds[groundId(x, y)];
  const wet = (x, y) => grid.depth(clampX(x), clampY(y)) >= 1;
  const deep = (x, y) => grid.depth(clampX(x), clampY(y)) >= 2;
  const ops = [];
  const sheet = T.sheet;
  const cells = (visit) => { for (let y = rect.y0; y < rect.y1; y++) for (let x = rect.x0; x < rect.x1; x++) visit(x, y); };
  const corners = (visit) => { for (let j = rect.y0; j <= rect.y1; j++) for (let i = rect.x0; i <= rect.x1; i++) visit(i, j); };
  const putCell = (o, x, y) => ops.push({ file: sheet, sx: o.sx, sy: o.sy, w: o.w, h: o.h, x: x * tile + o.dx, y: y * tile + o.dy });
  const putCorner = (o, i, j, file = sheet) => ops.push({ file, sx: o.sx, sy: o.sy, w: o.w, h: o.h, x: i * tile - half + o.dx, y: j * tile - half + o.dy });
  const near = (x, y, test) => {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && test(x + dx, y + dy)) return true;
    return false;
  };
  const allWet = (i, j) => cornerMask(wet, i, j) === 15;

  const isSand = (x, y) => !wet(x, y) && G(x, y).set === 'sand';
  // Bare ground (dirt, stone) on a shore that is sandy nearby is drawn as part of the beach: the
  // sand bank tile beside it bakes sand in, so the beach must continue there rather than stop dead.
  const beach = (x, y) => isSand(x, y) || (!wet(x, y) && G(x, y).set === undefined && near(x, y, wet) && near(x, y, isSand));
  const isGrassy = (x, y) => G(x, y).set === 'grass';
  // Water counts as inside every land region, so land never draws an edge toward water: the
  // water's own bank does that. Grass next to sand has sand under it, so their edge is sand, not dirt.
  const inSand = (x, y) => wet(x, y) || beach(x, y) || (isGrassy(x, y) && near(x, y, isSand));
  const isGrassyDry = (x, y) => !wet(x, y) && isGrassy(x, y);
  const inWetSand = (x, y) => wet(x, y) || (beach(x, y) && near(x, y, wet));

  // 1. underlay fills, per cell
  cells((x, y) => {
    const fills = T.fills[G(x, y).underlay];
    const f = fills[Math.floor(cellHash(x, y, 3) * fills.length)];
    putCell({ sx: f[0] * tile, sy: f[1] * tile, w: tile, h: tile, dx: 0, dy: 0 }, x, y);
  });
  // 2. sand, 3. wet sand along water: corner tiles. Tiles wholly under water are skipped. Wet
  // sand has dry sand baked around it, so it is drawn only on tiles that are all sand underneath.
  for (const [region, setId] of [[inSand, 'sand'], [inWetSand, 'wet_sand']]) {
    const set = T.sets[setId];
    corners((i, j) => {
      const mask = cornerMask(region, i, j);
      if (mask === 0 || allWet(i, j)) return;
      if (setId === 'wet_sand' && cornerMask(inSand, i, j) !== 15) return;
      for (const o of dualOps(set, mask, i, j, tile, 1)) putCorner(o, i, j);
    });
  }
  // 4. water: corner tiles with any wet corner. Bank tiles have the land beside the water baked
  // in, so one bank style is chosen per tile, matching what the land layers show around it:
  // sand wherever any dry corner is sand (sand reaches most of the way across a tile), else
  // dirt for dirt or stone, else grass (whose own layer is drawn over the bank afterwards).
  const bankFor = (i, j) => {
    let best = null;
    for (const k of ['nw', 'ne', 'sw', 'se']) {
      const [x, y] = quarterCell(k, i, j);
      if (wet(x, y)) continue;
      const g = beach(x, y) ? 'sand' : groundId(x, y);
      const style = T.waterBanks[g] ?? fail(`no water bank style for ground ${g}`);
      if (best === null || BANK_PRIORITY.indexOf(style) < BANK_PRIORITY.indexOf(best)) best = style;
    }
    return T.sets[best ?? T.waterBanks.grass];
  };
  corners((i, j) => {
    const mask = cornerMask(wet, i, j);
    if (mask === 0) return;
    const bank = bankFor(i, j);
    for (const o of dualOps(bank, mask, i, j, tile, 2)) putCorner(o, i, j);
  });
  // 5. deep water: around cells of depth 2+ whose 8 neighbours all hold water
  const deepSet = T.sets.deep_water;
  const deepCell = (x, y) => deep(x, y) && !near(x, y, (a, b) => !wet(a, b));
  corners((i, j) => {
    const mask = cornerMask(deepCell, i, j);
    if (mask === 0) return;
    for (const o of dualOps(deepSet, mask, i, j, tile, 4)) putCorner(o, i, j);
  });
  // 6. grass, over the water's bank: its edge has a transparent outside, so a grassy shore
  // keeps its blades over a thin strip of the bank instead of being cut by the bank tile.
  const grassSet = T.sets.grass;
  corners((i, j) => {
    const mask = cornerMask(isGrassyDry, i, j);
    if (mask === 0) return;
    for (const o of dualOps(grassSet, mask, i, j, tile, 1, 'separate')) putCorner(o, i, j);
  });
  // 6a. road: cobbles with a kerb, transparent outside, drawn over the grass. Edges fall on cell
  // boundaries, so a one-cell road is a full tile wide; a road cell beside water stops at the bank.
  if (T.sets.road) {
    const inRoad = (x, y) => !wet(x, y) && G(x, y).set === 'road';
    const roadSet = T.sets.road;
    corners((i, j) => {
      const mask = cornerMask(inRoad, i, j);
      if (mask === 0) return;
      for (const o of dualOps(roadSet, mask, i, j, tile, 5)) putCorner(o, i, j, roadSet.sheet ?? sheet);
    });
  }
  // 6b. tilled soil: furrowed field soil over the grass edge, transparent outside
  if (T.sets.tilled_soil) {
    const inTilled = (x, y) => !wet(x, y) && G(x, y).set === 'tilled_soil';
    const tilledSet = T.sets.tilled_soil;
    corners((i, j) => {
      const mask = cornerMask(inTilled, i, j);
      if (mask === 0) return;
      for (const o of dualOps(tilledSet, mask, i, j, tile, 6)) putCorner(o, i, j, tilledSet.sheet ?? sheet);
    });
  }
  // 7. decals (meadow flowers, stone pebbles): deterministic, one per cell at most, never on water
  // or next to it (where a bank is drawn over the cell's edge)
  cells((x, y) => {
    if (wet(x, y) || near(x, y, wet)) return;
    const d = G(x, y).decals;
    if (!d || cellHash(x, y, 7) >= d.perTile) return;
    const file = d.files[Math.floor(cellHash(x, y, 8) * d.files.length)];
    ops.push({ file, decal: true, x: x * tile + Math.floor(cellHash(x, y, 9) * 16), y: y * tile + Math.floor(cellHash(x, y, 10) * 16) });
  });
  // 8. Ground detail: paint each layer across the map before the next.
  const layerCount = Math.max(0, ...Object.values(T.grounds).map((ground) => ground.detail?.length ?? 0));
  const offset = (space, hash) => space < 0 ? Math.floor(space / 2) : Math.floor(hash * (space + 1));
  for (let index = 0; index < layerCount; index++) {
    const salt = 12 + index * 4;
    cells((x, y) => {
      const layer = G(x, y).detail?.[index];
      if (!layer || wet(x, y) || near(x, y, wet) || cellHash(x, y, salt) >= layer.perTile) return;
      const piece = layer.pieces[Math.floor(cellHash(x, y, salt + 1) * layer.pieces.length)];
      if (!piece) return;
      const [w, h] = piece.size;
      ops.push({
        file: piece.file, decal: true,
        x: x * tile + offset(tile - w, cellHash(x, y, salt + 2)),
        y: y * tile + offset(tile - h, cellHash(x, y, salt + 3)),
      });
    });
  }
  return ops;
}

function fail(msg) {
  throw new Error(msg);
}
