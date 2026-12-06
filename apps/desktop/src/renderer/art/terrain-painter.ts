import { cellHash, cornerMask, dualOps, quarterCell, type CellOp, type Quarter } from './autotile.js';
import type { AssetManifest, TerrainGround, TerrainSet } from './manifest.js';

/** The ground and water of a map, as the painter reads them. */
export interface TerrainGrid {
  readonly width: number;
  readonly height: number;
  ground(x: number, y: number): string;
  depth(x: number, y: number): number;
}

/** Cells x0 <= x < x1, y0 <= y < y1. */
export interface CellRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Draw a rectangle of a terrain sheet (`file`), or a whole decal image, at map pixel (x, y). */
export type TerrainOp =
  | { readonly kind: 'sheet'; readonly file: string; readonly sx: number; readonly sy: number; readonly w: number; readonly h: number; readonly x: number; readonly y: number }
  | { readonly kind: 'decal'; readonly file: string; readonly x: number; readonly y: number };

/** Which bank style wins when a water tile touches several grounds. */
const BANK_PRIORITY = ['water_sand_bank', 'water_dirt_bank', 'water_grass_bank'];
const CORNERS: readonly Quarter[] = ['nw', 'ne', 'sw', 'se'];

/**
 * Turns ground and water into ordered draw operations, following the manifest's terrain sets.
 * Ported from tools/asset-pipeline/runtime/terrain.mjs; a test checks that both produce exactly
 * the same operations in the same order.
 *
 * The layers use corner-based ("dual grid") tiles: display tile (i, j) sits on the corners of
 * cells (i-1..i, j-1..j), half a tile up and left of cell (i, j). Region boundaries therefore fall
 * between cell centres, so any shape the simulation makes reads correctly: a one-cell stream is
 * a narrow ribbon of water, a lone sand cell a small rounded patch, a diagonal step stays joined.
 * The underlay and decals stay per cell.
 *
 * Layers: 1 dirt underlay, 2 sand, 3 wet sand by water, 4 water with banks (one bank style per
 * tile, since the banks have the land beside them baked in), 5 deep water, 6 grass (the one set
 * with a transparent outside, drawn last so its blades overhang the bank and a diagonal grass
 * step stays apart, leaving the water joined), 6a road (cobbles over the grass; one-cell roads are
 * a full tile wide), 6b tilled soil (furrowed field over the grass), 7 decals, 8 detail. A set may name its
 * own sheet, so ops carry the file they cut from.
 *
 * Ops can be produced for any rectangle of cells (the cells inside it and the corner tiles
 * touching it), so the renderer repaints only around changed tiles. Corner tiles and decals reach
 * past the rectangle; callers clip to the area they repaint.
 */
export class TerrainPainter {
  private readonly tile: number;

  constructor(
    private readonly manifest: AssetManifest,
    private readonly themeId: string,
  ) {
    this.tile = manifest.terrain.tileSize;
  }

  get tileSize(): number {
    return this.tile;
  }

  ops(grid: TerrainGrid, rect: CellRect): TerrainOp[] {
    const T = this.manifest.terrain;
    const theme = this.manifest.themes[this.themeId];
    if (!theme) {
      throw new Error(`No art theme ${this.themeId}`);
    }
    const tile = this.tile;
    const half = tile / 2;
    const clampX = (x: number): number => Math.max(0, Math.min(grid.width - 1, x));
    const clampY = (y: number): number => Math.max(0, Math.min(grid.height - 1, y));
    const groundId = (x: number, y: number): string => {
      const kind = grid.ground(clampX(x), clampY(y));
      // An unknown kind draws as plain grass rather than stopping the whole map.
      return theme.ground[kind] ?? 'grass';
    };
    const G = (x: number, y: number): TerrainGround => T.grounds[groundId(x, y)] ?? { underlay: 'dirt' };
    const wet = (x: number, y: number): boolean => grid.depth(clampX(x), clampY(y)) >= 1;
    const deep = (x: number, y: number): boolean => grid.depth(clampX(x), clampY(y)) >= 2;
    const set = (id: string): TerrainSet => {
      const found = T.sets[id];
      if (!found) throw new Error(`No terrain set ${id}`);
      return found;
    };
    const near = (x: number, y: number, test: (x: number, y: number) => boolean): boolean => {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx || dy) && test(x + dx, y + dy)) return true;
        }
      }
      return false;
    };

    const out: TerrainOp[] = [];
    const putCell = (o: CellOp, x: number, y: number): void => {
      out.push({ kind: 'sheet', file: T.sheet, sx: o.sx, sy: o.sy, w: o.w, h: o.h, x: x * tile + o.dx, y: y * tile + o.dy });
    };
    const putCorner = (o: CellOp, i: number, j: number, file: string = T.sheet): void => {
      out.push({ kind: 'sheet', file, sx: o.sx, sy: o.sy, w: o.w, h: o.h, x: i * tile - half + o.dx, y: j * tile - half + o.dy });
    };
    const cells = (visit: (x: number, y: number) => void): void => {
      for (let y = rect.y0; y < rect.y1; y++) {
        for (let x = rect.x0; x < rect.x1; x++) visit(x, y);
      }
    };
    const corners = (visit: (i: number, j: number) => void): void => {
      for (let j = rect.y0; j <= rect.y1; j++) {
        for (let i = rect.x0; i <= rect.x1; i++) visit(i, j);
      }
    };
    const allWet = (i: number, j: number): boolean => cornerMask(wet, i, j) === 15;

    const isSand = (x: number, y: number): boolean => !wet(x, y) && G(x, y).set === 'sand';
    // Bare ground (dirt, stone) on a shore that is sandy nearby is part of the beach: the sand
    // bank beside it has sand baked in, so the beach continues there rather than stopping dead.
    const beach = (x: number, y: number): boolean => isSand(x, y) || (!wet(x, y) && G(x, y).set === undefined && near(x, y, wet) && near(x, y, isSand));
    const isGrassy = (x: number, y: number): boolean => G(x, y).set === 'grass';
    // Water counts as inside the sand regions, so they never draw an edge toward water (the bank
    // does). Grass next to sand has sand under it, so their edge is sand, not dirt.
    const inSand = (x: number, y: number): boolean => wet(x, y) || beach(x, y) || (isGrassy(x, y) && near(x, y, isSand));
    const isGrassyDry = (x: number, y: number): boolean => !wet(x, y) && isGrassy(x, y);
    const inWetSand = (x: number, y: number): boolean => wet(x, y) || (beach(x, y) && near(x, y, wet));

    // 1. Underlay fills, per cell.
    cells((x, y) => {
      const fills = T.fills[G(x, y).underlay] ?? T.fills['dirt'] ?? [];
      const f = fills[Math.floor(cellHash(x, y, 3) * fills.length)];
      if (f) putCell({ sx: f[0] * tile, sy: f[1] * tile, w: tile, h: tile, dx: 0, dy: 0 }, x, y);
    });
    // 2. Sand, 3. wet sand: corner tiles, skipping those wholly under water. Wet sand has dry sand
    // baked around it, so it goes only on tiles that are all sand underneath.
    const sandSet = set('sand');
    const wetSandSet = set('wet_sand');
    corners((i, j) => {
      const mask = cornerMask(inSand, i, j);
      if (mask === 0 || allWet(i, j)) return;
      for (const o of dualOps(sandSet, mask, i, j, tile, 1)) putCorner(o, i, j);
    });
    corners((i, j) => {
      const mask = cornerMask(inWetSand, i, j);
      if (mask === 0 || allWet(i, j) || cornerMask(inSand, i, j) !== 15) return;
      for (const o of dualOps(wetSandSet, mask, i, j, tile, 1)) putCorner(o, i, j);
    });
    // 4. Water. One bank style per tile, matching what the land shows around it: sand where any
    // dry corner is beach, else dirt for dirt or stone, else grass (drawn over the bank later).
    const bankFor = (i: number, j: number): TerrainSet => {
      let best: string | undefined;
      for (const q of CORNERS) {
        const [x, y] = quarterCell(q, i, j);
        if (wet(x, y)) continue;
        const style = T.waterBanks[beach(x, y) ? 'sand' : groundId(x, y)] ?? T.waterBanks['grass'] ?? 'water_grass_bank';
        if (best === undefined || BANK_PRIORITY.indexOf(style) < BANK_PRIORITY.indexOf(best)) best = style;
      }
      return set(best ?? T.waterBanks['grass'] ?? 'water_grass_bank');
    };
    corners((i, j) => {
      const mask = cornerMask(wet, i, j);
      if (mask === 0) return;
      for (const o of dualOps(bankFor(i, j), mask, i, j, tile, 2)) putCorner(o, i, j);
    });
    // 5. Deep water, around cells of depth 2+ whose neighbours all hold water.
    const deepSet = set('deep_water');
    const deepCell = (x: number, y: number): boolean => deep(x, y) && !near(x, y, (a, b) => !wet(a, b));
    corners((i, j) => {
      const mask = cornerMask(deepCell, i, j);
      if (mask === 0) return;
      for (const o of dualOps(deepSet, mask, i, j, tile, 4)) putCorner(o, i, j);
    });
    // 6. Grass, over the banks; diagonal steps kept apart so the water under them stays joined.
    const grassSet = set('grass');
    corners((i, j) => {
      const mask = cornerMask(isGrassyDry, i, j);
      if (mask === 0) return;
      for (const o of dualOps(grassSet, mask, i, j, tile, 1, 'separate')) putCorner(o, i, j);
    });
    // 6a. Road, then 6b tilled soil: transparent-outside sets over the grass. Their edges fall on
    // cell boundaries, so a one-cell road is a full tile wide; a road cell beside water stops at
    // the bank (a bridge crosses). Both are skipped on a manifest without them.
    for (const [setId, salt] of [['road', 5], ['tilled_soil', 6]] as const) {
      const layer = T.sets[setId];
      if (!layer) continue;
      const inLayer = (x: number, y: number): boolean => !wet(x, y) && G(x, y).set === setId;
      corners((i, j) => {
        const mask = cornerMask(inLayer, i, j);
        if (mask === 0) return;
        for (const o of dualOps(layer, mask, i, j, tile, salt)) putCorner(o, i, j, layer.sheet ?? T.sheet);
      });
    }
    // 7. Decals: meadow flowers and stone pebbles, at most one per cell, never on or by water.
    cells((x, y) => {
      if (wet(x, y) || near(x, y, wet)) return;
      const decals = G(x, y).decals;
      if (!decals || cellHash(x, y, 7) >= decals.perTile) return;
      const file = decals.files[Math.floor(cellHash(x, y, 8) * decals.files.length)];
      if (file) {
        out.push({ kind: 'decal', file, x: x * tile + Math.floor(cellHash(x, y, 9) * 16), y: y * tile + Math.floor(cellHash(x, y, 10) * 16) });
      }
    });
    // 8. Ground detail: paint each layer across the map before the next.
    const layerCount = Math.max(0, ...Object.values(T.grounds).map((ground) => ground.detail?.length ?? 0));
    const offset = (space: number, hash: number) => space < 0 ? Math.floor(space / 2) : Math.floor(hash * (space + 1));
    for (let index = 0; index < layerCount; index++) {
      const salt = 12 + index * 4;
      cells((x, y) => {
        const layer = G(x, y).detail?.[index];
        if (!layer || wet(x, y) || near(x, y, wet) || cellHash(x, y, salt) >= layer.perTile) return;
        const piece = layer.pieces[Math.floor(cellHash(x, y, salt + 1) * layer.pieces.length)];
        if (!piece) return;
        const [w, h] = piece.size;
        out.push({
          file: piece.file, kind: 'decal',
          x: x * tile + offset(tile - w, cellHash(x, y, salt + 2)),
          y: y * tile + offset(tile - h, cellHash(x, y, salt + 3)),
        });
      });
    }
    return out;
  }
}

/** How far a change reaches: the autotile reads neighbours, and sand and deep water read neighbours of neighbours. */
export const CHANGE_REACH = 2;

/**
 * The areas to redraw after the given cells changed, one rectangle per chunk of `chunk` x `chunk`
 * cells that any affected cell falls in. A dam can move water across the whole map, so changes
 * are grouped by chunk rather than merged into one map-wide box.
 */
export function dirtyRegions(changed: Iterable<{ readonly x: number; readonly y: number }>, width: number, height: number, chunk: number): CellRect[] {
  const boxes = new Map<number, { x0: number; y0: number; x1: number; y1: number }>();
  const chunksPerRow = Math.ceil(width / chunk);
  for (const c of changed) {
    for (let y = Math.max(0, c.y - CHANGE_REACH); y <= Math.min(height - 1, c.y + CHANGE_REACH); y++) {
      for (let x = Math.max(0, c.x - CHANGE_REACH); x <= Math.min(width - 1, c.x + CHANGE_REACH); x++) {
        const key = Math.floor(y / chunk) * chunksPerRow + Math.floor(x / chunk);
        const box = boxes.get(key);
        if (box) {
          box.x0 = Math.min(box.x0, x);
          box.y0 = Math.min(box.y0, y);
          box.x1 = Math.max(box.x1, x + 1);
          box.y1 = Math.max(box.y1, y + 1);
        } else {
          boxes.set(key, { x0: x, y0: y, x1: x + 1, y1: y + 1 });
        }
      }
    }
  }
  return [...boxes.values()];
}
