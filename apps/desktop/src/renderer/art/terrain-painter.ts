import { cellHash, cellOps, maskOf, type CellOp } from './autotile.js';
import type { AssetManifest, AutotileQuad, TerrainGround, TerrainSet } from './manifest.js';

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

/** Draw a rectangle of the terrain sheet, or a whole decal image, at map pixel (x, y). */
export type TerrainOp =
  | { readonly kind: 'sheet'; readonly sx: number; readonly sy: number; readonly w: number; readonly h: number; readonly x: number; readonly y: number }
  | { readonly kind: 'decal'; readonly file: string; readonly x: number; readonly y: number };

/**
 * Turns ground and water into ordered draw operations, following the manifest's layer rules:
 * dirt underlay, sand, wet sand by water, grass, decals, water with per-quadrant banks, deep water.
 * Ported from tools/asset-pipeline/runtime/terrain.mjs; for the whole map it produces exactly the
 * reference's operations in the same order (a test checks this).
 *
 * Any water shape works, because banks are chosen from the live depth grid: a dam that reroutes
 * a stream is simply a different grid. Ops can be produced for any rectangle, so the renderer
 * redraws only around changed tiles. Each cell's ops stay inside the cell except decals, which may
 * spill a little to the right and down; callers clip to the area they redraw.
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
    const table = this.manifest.autotile.table;
    const theme = this.manifest.themes[this.themeId];
    if (!theme) {
      throw new Error(`No art theme ${this.themeId}`);
    }
    const tile = this.tile;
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

    const out: TerrainOp[] = [];
    const put = (o: CellOp, x: number, y: number): void => {
      out.push({ kind: 'sheet', sx: o.sx, sy: o.sy, w: o.w, h: o.h, x: x * tile + o.dx, y: y * tile + o.dy });
    };
    const each = (visit: (x: number, y: number) => void): void => {
      for (let y = rect.y0; y < rect.y1; y++) {
        for (let x = rect.x0; x < rect.x1; x++) visit(x, y);
      }
    };

    const nextToSand = (x: number, y: number): boolean => {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx || dy) && !wet(x + dx, y + dy) && G(x + dx, y + dy).set === 'sand') return true;
        }
      }
      return false;
    };
    const isGrassy = (x: number, y: number): boolean => G(x, y).set === 'grass';
    // Water cells count as inside every land region, so land never draws an edge toward water:
    // the water tile's own bank does that.
    const inSand = (x: number, y: number): boolean => wet(x, y) || G(x, y).set === 'sand' || (isGrassy(x, y) && nextToSand(x, y));
    const inGrass = (x: number, y: number): boolean => wet(x, y) || isGrassy(x, y);
    const nearWater = (x: number, y: number): boolean => {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx || dy) && wet(x + dx, y + dy)) return true;
        }
      }
      return false;
    };
    const inWetSand = (x: number, y: number): boolean => wet(x, y) || (G(x, y).set === 'sand' && nearWater(x, y));

    // 1. Underlay fills.
    each((x, y) => {
      const fills = T.fills[G(x, y).underlay] ?? T.fills['dirt'] ?? [];
      const f = fills[Math.floor(cellHash(x, y, 3) * fills.length)];
      if (f) put({ sx: f[0] * tile, sy: f[1] * tile, w: tile, h: tile, dx: 0, dy: 0 }, x, y);
    });
    // 2. Sand, 2b. wet sand along water, 3. grass.
    const regions: readonly (readonly [(x: number, y: number) => boolean, string])[] = [
      [inSand, 'sand'],
      [inWetSand, 'wet_sand'],
      [inGrass, 'grass'],
    ];
    for (const [region, setId] of regions) {
      const regionSet = set(setId);
      each((x, y) => {
        if (wet(x, y) || !region(x, y)) return;
        for (const o of cellOps(table, () => regionSet, maskOf(region, x, y), x, y, tile, 1)) put(o, x, y);
      });
    }
    // 4. Decals: meadow flowers and stone pebbles, at most one per cell, chosen by hash.
    each((x, y) => {
      if (wet(x, y)) return;
      const decals = G(x, y).decals;
      if (!decals || cellHash(x, y, 7) >= decals.perTile) return;
      const file = decals.files[Math.floor(cellHash(x, y, 8) * decals.files.length)];
      if (file) {
        out.push({ kind: 'decal', file, x: x * tile + Math.floor(cellHash(x, y, 9) * 16), y: y * tile + Math.floor(cellHash(x, y, 10) * 16) });
      }
    });
    // 5. Water, each quadrant's bank in the style of the ground just outside it.
    const bankFor = (x: number, y: number, q: AutotileQuad | null): TerrainSet => {
      if (!q) return set(T.waterBanks['grass'] ?? 'water_grass_bank');
      const dx = q.q.endsWith('w') ? -1 : 1;
      const dy = q.q.startsWith('n') ? -1 : 1;
      const [ox, oy] = q.type === 'v' ? [x + dx, y] : q.type === 'h' ? [x, y + dy] : q.type === 'inner' ? [x + dx, y + dy] : [x, y + dy];
      const g = wet(ox, oy) ? 'grass' : groundId(ox, oy);
      return set(T.waterBanks[g] ?? 'water_grass_bank');
    };
    const waterFill = set('water_grass_bank').fills[0];
    each((x, y) => {
      if (!wet(x, y)) return;
      // Water fill first: some bank blobs have transparent centres.
      if (waterFill) put({ sx: waterFill[0] * tile, sy: waterFill[1] * tile, w: tile, h: tile, dx: 0, dy: 0 }, x, y);
      for (const o of cellOps(table, (q) => bankFor(x, y, q), maskOf(wet, x, y), x, y, tile, 2)) put(o, x, y);
    });
    // 6. Deep water, where every neighbour holds water too.
    const deepSet = set('deep_water');
    const deepRegion = (x: number, y: number): boolean => deep(x, y) && maskOf(wet, x, y) === 255;
    each((x, y) => {
      if (!deepRegion(x, y)) return;
      for (const o of cellOps(table, () => deepSet, maskOf(deepRegion, x, y), x, y, tile, 4)) put(o, x, y);
    });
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
