import { describe, expect, it } from 'vitest';
import { ORTHOGONAL } from '../core/geometry.js';
import { SeededRandom } from '../core/random.js';
import { WILD_MEADOW } from '../generation/theme.js';
import { WorldGenerator } from '../generation/world-generator.js';
import { createDefaultKinds } from '../world/kinds.js';
import type { TileGrid } from '../world/tile-grid.js';
import { GridWaterTerrain } from './grid-water-terrain.js';
import { OFF_MAP, WaterSystem, diffWater, type WaterField } from './water-system.js';

const kinds = createDefaultKinds();
const water = new WaterSystem();
const SEEDS = Array.from({ length: 40 }, (_, i) => i);

function generated(seed: number): TileGrid {
  return new WorldGenerator().generate({ width: 64, height: 40, seed, theme: WILD_MEADOW, kinds, villagerCount: 4 }).grid;
}

function springs(grid: TileGrid): number[] {
  return grid.allFeatures().filter((f) => kinds.features.get(f.kind)?.emitsWater === true).map((f) => grid.index(f.x, f.y));
}

/** Every wet tile, reached from the springs through orthogonally adjacent wet tiles. */
function wetReachableFromSprings(grid: TileGrid, field: WaterField): Set<number> {
  const seen = new Set<number>(springs(grid).filter((s) => (field.depth[s] as number) > 0));
  const queue = [...seen];
  for (let q = 0; q < queue.length; q++) {
    const { x, y } = grid.pointOf(queue[q] as number);
    for (const o of ORTHOGONAL) {
      if (!grid.inBounds(x + o.dx, y + o.dy)) continue;
      const ni = grid.index(x + o.dx, y + o.dy);
      if (seen.has(ni) || field.depth[ni] === 0) continue;
      seen.add(ni);
      queue.push(ni);
    }
  }
  return seen;
}

describe('WaterSystem properties on generated maps', () => {
  it.each(SEEDS)('seed %i: water only where a spring feeds it, and every course leaves the map', (seed) => {
    const grid = generated(seed);
    const field = water.compute(new GridWaterTerrain(grid, kinds.features));
    const wet = field.depth.reduce((n, d) => n + (d > 0 ? 1 : 0), 0);
    expect(springs(grid).length).toBeGreaterThan(0);
    expect(wet).toBeGreaterThan(0);
    // No orphan water: everything wet is connected to a spring through water.
    expect(wetReachableFromSprings(grid, field).size).toBe(wet);
    // Each spring's course ends off the map within one visit per tile (no loops).
    for (const s of springs(grid)) {
      let c = s;
      let steps = 0;
      while (c !== OFF_MAP && steps <= grid.size) {
        c = field.flowsTo[c] as number;
        steps++;
      }
      expect(c).toBe(OFF_MAP);
    }
    // Without springs there is no water at all.
    const dry = water.compute(new GridWaterTerrain(grid, kinds.features, new Map(springs(grid).map((s) => [s, null]))));
    expect(dry.depth.every((d) => d === 0)).toBe(true);
  });

  it.each(SEEDS)('seed %i: raising a stream tile to a crest, then clearing it, restores the water exactly', (seed) => {
    const grid = generated(seed);
    const terrain = new GridWaterTerrain(grid, kinds.features);
    const original = water.compute(terrain);
    expect(diffWater(original.depth, water.compute(terrain).depth, grid.width)).toEqual([]);
    const rng = new SeededRandom(seed);
    const stream = [...original.depth.keys()].filter((i) => original.depth[i] === 1 && grid.featureAtIndex(i) === undefined);
    for (const at of rng.shuffled(stream).slice(0, 5)) {
      // Naming the tile a dam, without a crest, is not a wall.
      const named = water.compute(new GridWaterTerrain(grid, kinds.features, new Map([[at, 'dam']])));
      expect(diffWater(original.depth, named.depth, grid.width)).toEqual([]);
      const ground = grid.elevationArray()[at] as number;
      const dammed = water.compute(new GridWaterTerrain(grid, kinds.features, new Map(), new Map([[at, ground + 8]])));
      const reach = wetReachableFromSprings(grid, dammed);
      expect(reach.size).toBe(dammed.depth.reduce((n, d) => n + (d > 0 ? 1 : 0), 0));
      let c = springs(grid)[0] as number;
      let steps = 0;
      while (c !== OFF_MAP && steps <= grid.size) {
        c = dammed.flowsTo[c] as number;
        steps++;
      }
      expect(c).toBe(OFF_MAP);
      const restored = water.compute(new GridWaterTerrain(grid, kinds.features));
      expect(diffWater(original.depth, restored.depth, grid.width)).toEqual([]);
    }
  });

  it('terminates when the tiles around a spring are raised, and the course still leaves the map', () => {
    const grid = generated(7);
    const s = springs(grid)[0] as number;
    const { x, y } = grid.pointOf(s);
    const raised = new Map<number, number>();
    for (const o of ORTHOGONAL) {
      if (!grid.inBounds(x + o.dx, y + o.dy)) continue;
      const i = grid.index(x + o.dx, y + o.dy);
      raised.set(i, (grid.elevationArray()[i] as number) + 12);
    }
    const field = water.compute(new GridWaterTerrain(grid, kinds.features, new Map(), raised));
    expect(field.depth[s]).toBeGreaterThan(0);
    let c = s;
    let steps = 0;
    while (c !== OFF_MAP && steps <= grid.size) {
      c = field.flowsTo[c] as number;
      steps++;
    }
    expect(c).toBe(OFF_MAP);
  });
});
