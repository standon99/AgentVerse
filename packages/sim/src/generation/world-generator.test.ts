import { describe, expect, it } from 'vitest';
import { ORTHOGONAL } from '../core/geometry.js';
import { WorldWalkability } from '../villagers/pathfinder.js';
import { World } from '../world.js';
import { createDefaultKinds } from '../world/kinds.js';
import { treeRoomView, whatTreeWouldCover } from '../world/tree-room.js';
import { WILD_MEADOW, type WorldTheme } from './theme.js';
import { WorldGenerator } from './world-generator.js';

describe('WorldGenerator', () => {
  it('keeps crowns clear of generated bridges before counting the trees', () => {
    const kinds = createDefaultKinds();
    const theme = { ...WILD_MEADOW, scatter: [{ kind: 'bridge', chance: 0.05 }, ...WILD_MEADOW.scatter] };
    const generated = new WorldGenerator().generate({ width: 64, height: 40, seed: 3, theme, kinds, villagerCount: 8 });
    const features = generated.grid.allFeatures();
    expect(features.some((feature) => feature.kind === 'bridge')).toBe(true);
    const trees = features.filter((feature) => kinds.features.require(feature.kind).tags.includes('tree'));
    expect(trees.length).toBeGreaterThan(0);
    const view = treeRoomView(generated.grid, kinds);
    for (const tree of trees) expect(whatTreeWouldCover(view, tree.x, tree.y)).toBeNull();
    expect(generated.treeTarget).toBe(trees.length);
  });
  it.each([1, 2, 3, 'village', 'hello world'])('seed %s: a varied, connected landscape', (seed) => {
    const kinds = createDefaultKinds();
    const g = new WorldGenerator().generate({ width: 64, height: 40, seed, theme: WILD_MEADOW, kinds, villagerCount: 30 });
    const counts = new Map<string, number>();
    for (const f of g.grid.allFeatures()) counts.set(f.kind, (counts.get(f.kind) ?? 0) + 1);
    expect(counts.get('spring')).toBe(WILD_MEADOW.water.springs);
    expect(counts.get('tree') ?? 0).toBeGreaterThan(100);
    expect(counts.get('rock') ?? 0).toBeGreaterThan(5);
    expect(g.spawnPoints).toHaveLength(30);
    expect(g.treeTarget).toBeGreaterThan(100);

    // Elevation spans the theme's levels; there is water running somewhere.
    const elevations = [...g.grid.elevationArray()];
    expect(Math.max(...elevations) - Math.min(...elevations)).toBeGreaterThan(WILD_MEADOW.terrain.elevationLevels / 2);
    expect([...g.grid.waterArray()].filter((d) => d > 0).length).toBeGreaterThan(10);

    // Every spawn point and every walkable tile around the start can be reached from the start.
    const walk = new WorldWalkability(g.grid, kinds);
    const seen = new Uint8Array(g.grid.size);
    const queue = [g.grid.index(g.start.x, g.start.y)];
    seen[queue[0] as number] = 1;
    for (let q = 0; q < queue.length; q++) {
      const { x, y } = g.grid.pointOf(queue[q] as number);
      for (const o of ORTHOGONAL) {
        if (!walk.isWalkable(x + o.dx, y + o.dy)) continue;
        const ni = g.grid.index(x + o.dx, y + o.dy);
        if (seen[ni] === 0) {
          seen[ni] = 1;
          queue.push(ni);
        }
      }
    }
    for (const p of g.spawnPoints) expect(seen[g.grid.index(p.x, p.y)]).toBe(1);
    // Nearly all walkable land is in the start's region (deep lakes may cut off a corner).
    let walkable = 0;
    for (let i = 0; i < g.grid.size; i++) {
      const p = g.grid.pointOf(i);
      if (walk.isWalkable(p.x, p.y)) walkable++;
    }
    expect(queue.length / walkable).toBeGreaterThan(0.95);
  });

  it('names landmarks an LLM can refer to', () => {
    const world = World.generate({ seed: 3 });
    const ids = world.landmarks().map((l) => l.id);
    expect(ids).toContain('spring_1');
    expect(ids.some((id) => id.startsWith('forest_'))).toBe(true);
    expect(ids.some((id) => id.startsWith('stream_'))).toBe(true);
    expect(ids.some((id) => id.startsWith('clearing_'))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('takes its kinds and labels from the theme, so a new theme is data', () => {
    const kinds = createDefaultKinds();
    kinds.features.register({ id: 'pine', label: 'pine', tags: ['tree', 'choppable'], stage: 'mature', blocksMovement: true, blocksWater: false, emitsWater: false, placeableOnWater: false, harvest: { item: 'wood', amount: 2, uses: 1, leaves: 'stump' } });
    const taiga: WorldTheme = {
      ...WILD_MEADOW,
      id: 'taiga',
      name: 'taiga',
      forest: { ...WILD_MEADOW.forest, stages: [{ kind: 'pine', share: 1 }] },
      ground: { ...WILD_MEADOW.ground, base: 'dirt' },
      landmarkLabels: { forest: 'pinewood' },
    };
    const world = World.generate({ seed: 5, theme: taiga, kinds });
    const features = world.features();
    expect(features.some((f) => f.kind === 'pine')).toBe(true);
    expect(features.some((f) => f.kind === 'tree')).toBe(false);
    expect(world.landmarks().some((l) => l.id.startsWith('pinewood_'))).toBe(true);
    // Existing actions understand the new kind through its tags.
    const v = world.villagers()[0];
    expect(v).toBeDefined();
    const r = world.submitIntent({ villagerId: v?.id ?? '', actionId: 'chop_tree', target: { type: 'none' }, source: 'user' });
    expect(r).toMatchObject({ accepted: true });
  });

  it('is deterministic: same seed, same map; different seed, different map', () => {
    const kinds = createDefaultKinds();
    const make = (seed: number): string => {
      const g = new WorldGenerator().generate({ width: 40, height: 30, seed, theme: WILD_MEADOW, kinds, villagerCount: 4 });
      return JSON.stringify([g.grid.groundArray(), [...g.grid.elevationArray()], g.grid.allFeatures(), g.spawnPoints]);
    };
    expect(make(11)).toBe(make(11));
    expect(make(11)).not.toBe(make(12));
  });
});
