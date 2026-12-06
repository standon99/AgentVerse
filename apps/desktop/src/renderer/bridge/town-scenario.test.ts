import { World } from '@agent-village/sim';
import { describe, expect, it } from 'vitest';
import { buildTown } from './town-scenario.js';

describe('the town preview scenario', () => {
  it('builds a town with everything the view draws, for seed 3', () => {
    const world = buildTown(World.generate({ seed: 3, villagerCount: 8 }));
    const kinds = new Set(world.features().map((f) => f.kind));
    for (const kind of ['town_hall', 'hut', 'storehouse', 'well', 'market_stall', 'lamp_post', 'fence', 'wall', 'gate', 'bridge', 'crop_seedling', 'crop_growing', 'crop_ripe', 'construction_site']) {
      expect(kinds, kind).toContain(kind);
    }
    const ground = new Set<string>();
    for (let y = 0; y < world.map.height; y++) for (let x = 0; x < world.map.width; x++) ground.add(world.map.groundAt(x, y));
    expect(ground).toContain('road');
    expect(ground).toContain('tilled_soil');
    expect(world.sites()).toHaveLength(1);
  });

  it('gives the same town for the same seed', () => {
    const a = buildTown(World.generate({ seed: 3, villagerCount: 8 }));
    const b = buildTown(World.generate({ seed: 3, villagerCount: 8 }));
    expect(JSON.stringify(a.snapshot().features)).toBe(JSON.stringify(b.snapshot().features));
  });
});
