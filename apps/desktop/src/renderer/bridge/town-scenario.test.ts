import { assessSiting, sitingView, treeRoomView, whatTreeWouldCover, World, type FeatureView, type SitingRule } from '@agentverse/sim';
import { describe, expect, it } from 'vitest';
import { buildTown } from './town-scenario.js';

describe('the town preview scenario', () => {
  it('builds a town with everything the view draws, for seed 3', () => {
    const world = buildTown(World.generate({ seed: 3, width: 64, height: 40, villagerCount: 8 })).growMap();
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

  it.each([1, 2, 3, 7, 42])('sites pieces along connected streets for seed %i', (seed) => {
    const world = buildTown(World.generate({ seed, villagerCount: 8 }));
    expect(parallelRoadPairs(world)).toBe(0);
    const view = sitingView(world.map, world.kinds);
    const meets = (rule: SitingRule, feature: FeatureView): boolean =>
      assessSiting(view, [{ rule, strength: 'recommendation', weight: 1, say: '' }], feature).penalty === 0;
    const housing = world.features().filter((feature) => world.placeables.get(feature.kind)?.category === 'housing');
    expect(housing.length).toBeGreaterThan(0);
    // Each building is judged by its own rule, which counts the rows its roof covers as part of it.
    const own = (feature: FeatureView, type: SitingRule['type']): SitingRule | undefined => world.placeables.get(feature.kind)?.siting.find((r) => r.rule.type === type)?.rule;
    const withRoadRule = housing.filter((feature) => own(feature, 'beside_road') !== undefined);
    expect(withRoadRule.filter((feature) => meets(own(feature, 'beside_road') as SitingRule, feature)).length / withRoadRule.length).toBeGreaterThanOrEqual(0.75);
    // No building stands where its roof hides a road or another building.
    for (const feature of housing) {
      const rule = own(feature, 'back_clear');
      if (rule) expect(meets(rule, feature), `${feature.kind} at ${feature.x},${feature.y} hides a road`).toBe(true);
    }
    // Nor where another building in front hides it.
    for (const feature of housing) {
      const rule = own(feature, 'not_hidden');
      if (rule) expect(meets(rule, feature), `${feature.kind} at ${feature.x},${feature.y} is hidden by a building in front`).toBe(true);
    }
    // Nothing stands on the doorstep of a building people go into.
    for (const feature of world.features()) {
      if (world.placeables.get(feature.kind)?.siting.some((r) => r.rule.type === 'off_doorstep') !== true) continue;
      expect(meets({ type: 'off_doorstep' }, feature), `${feature.kind} at ${feature.x},${feature.y} stands on a doorstep`).toBe(true);
    }
    for (const feature of world.features()) {
      if (feature.kind === 'signpost') expect(meets({ type: 'at_junction', within: 1 }, feature), feature.kind).toBe(true);
      if (['lamp_post', 'cart', 'wagon'].includes(feature.kind)) {
        expect(meets({ type: 'beside_road', within: 1 }, feature), feature.kind).toBe(true);
      }
    }
    // No two signposts crowd each other: the rule measures in whole tiles square about the piece, so the larger of the two gaps is at least 6.
    const signposts = world.features().filter((feature) => feature.kind === 'signpost');
    for (const [index, a] of signposts.entries()) {
      for (const b of signposts.slice(index + 1)) {
        expect(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)), `signposts at ${a.x},${a.y} and ${b.x},${b.y}`).toBeGreaterThanOrEqual(6);
      }
    }
  });

  it.each([1, 2, 3, 7, 42])('keeps tree crowns clear of the finished town for seed %i', (seed) => {
    const world = buildTown(World.generate({ seed, villagerCount: 8 }));
    // The preview deliberately leaves a hut in progress. Finish it before checking the built layout.
    world.completeConstructionNow();
    const view = treeRoomView(world.map, world.kinds);
    for (const feature of world.features()) {
      if (feature.placedBy === 'user' || !world.kinds.features.require(feature.kind).tags.includes('tree')) continue;
      expect(whatTreeWouldCover(view, feature.x, feature.y), `tree at ${feature.x},${feature.y}`).toBeNull();
    }
  });
});

function parallelRoadPairs(world: World): number {
  const { map } = world;
  let pairs = 0;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (map.groundAt(x, y) !== 'road') continue;
      for (const [dx, dy] of [[0, -1], [-1, 0]] as const) {
        if (!map.inBounds(x + 2 * dx, y + 2 * dy) || map.groundAt(x + 2 * dx, y + 2 * dy) !== 'road') continue;
        if (map.groundAt(x + dx, y + dy) !== 'road' && map.waterAt(x + dx, y + dy) === 0 && map.featureAt(x + dx, y + dy)?.kind !== 'bridge') pairs++;
      }
    }
  }
  return pairs;
}
