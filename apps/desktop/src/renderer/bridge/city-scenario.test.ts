import { assessSiting, sitingView, treeRoomView, whatTreeWouldCover, World, type FeatureView, type SitingRule } from '@agentverse/sim';
import { describe, expect, it } from 'vitest';
import { buildCity } from './city-scenario.js';

describe('the city preview scenario', () => {
  const logs: string[] = [];
  const world = buildCity(World.generate({ seed: 3, width: 64, height: 40, villagerCount: 8 }), (line) => logs.push(line)).growMap();
  const kinds = new Set(world.features().map((f) => f.kind));

  it('has every new building and prop for seed 3, or says in one line which it skipped', () => {
    const wanted = ['shop', 'tavern', 'townhouse', 'workshop', 'watchtower', 'stone_keep', 'quarry', 'fountain', 'statue', 'bench', 'signpost', 'hay_bale', 'barrel', 'crate', 'sacks', 'woodpile', 'flower_planter', 'scarecrow', 'cart', 'wagon', 'rowboat'];
    for (const kind of wanted) {
      const skipped = logs.some((line) => line.includes(kind.replace('_', ' ')) || (kind === 'stone_keep' && line.includes('keep')) || (kind === 'hay_bale' && line.includes('hay')));
      expect(kinds.has(kind) || skipped, kind).toBe(true);
    }
    expect(logs.every((line) => line.startsWith('City scenario: no '))).toBe(true);
  });

  it('keeps the town and adds animals of every species it could place', () => {
    for (const kind of ['town_hall', 'hut', 'bridge', 'gate']) expect(kinds, kind).toContain(kind);
    const species = new Set(world.animals().map((a) => a.species));
    for (const s of ['sheep', 'cow', 'chicken', 'dog', 'cat', 'duck']) expect(species.has(s) || logs.some((l) => l.includes(s === 'chicken' ? 'hen' : s)), s).toBe(true);
  });

  it('is the same for the same seed, and leaves nothing half built but the town\'s hut', () => {
    const again = buildCity(World.generate({ seed: 3, width: 64, height: 40, villagerCount: 8 }), () => undefined).growMap();
    expect(JSON.stringify(again.snapshot().features)).toBe(JSON.stringify(world.snapshot().features));
    expect(world.sites()).toHaveLength(1);
  });

  it.each([1, 2, 3, 7, 42])('sites pieces along connected streets for seed %i', (seed) => {
    const world = buildCity(World.generate({ seed, villagerCount: 8 }), () => undefined);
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

  it.each([1, 2, 3, 7, 42])('keeps tree crowns clear of the finished city for seed %i', (seed) => {
    const world = buildCity(World.generate({ seed, villagerCount: 8 }), () => undefined);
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
