import { describe, expect, it } from 'vitest';
import { watch } from '../testing/action-oracle.js';
import { runUntil, sketchWorld } from '../testing/sketch-world.js';
import { World } from '../world.js';

const rows = Array.from({ length: 18 }, () => '.'.repeat(26));
const use = (world: World, villagerId = 'mia') => world.submitIntent({ villagerId, actionId: 'campfire', source: 'user' });
const restore = (world: World) => World.restore(JSON.parse(JSON.stringify(world.snapshot())));
const fires = (world: World) => world.features().filter(({ kind }) => kind === 'campfire');
const performing = (world: World, id = 'mia') => world.villager(id)?.task?.phase === 'performing';

function withWood(world: World): World {
  const saved = world.snapshot();
  return World.restore({ ...saved, villagers: saved.villagers.map((villager) => ({ ...villager, inventory: { wood: 4 } })) });
}

function placeFire(world: World, x: number, y: number): void {
  expect(world.place({ at: { x, y }, placeable: 'campfire', source: 'director' })).toMatchObject({ accepted: true });
  // In Creative the director's fire stands at once; finishing is then a no-op.
  world.completeConstructionNow();
  expect(fires(world)).toContainEqual(expect.objectContaining({ x, y }));
}

describe('campfires', () => {
  it('assigns four different sides for free and refuses the fifth even when there is spare wood', () => {
    const world = withWood(sketchWorld({ rows, villagers: { mia: [1, 5], otto: [7, 1], ada: [14, 5], bram: [7, 10], ivy: [11, 9] } }));
    placeFire(world, 7, 5);
    const seen = watch(world);
    for (const id of ['mia', 'otto', 'ada', 'bram']) expect(use(world, id)).toMatchObject({ accepted: true });
    expect(use(world, 'ivy')).toMatchObject({ accepted: false, code: 'target_reserved' });
    runUntil(world, () => ['mia', 'otto', 'ada', 'bram'].every((id) => performing(world, id)));
    expect(seen.bad).toEqual([]);
    expect(seen.started.map(({ facing }) => facing).sort()).toEqual(['e', 'n', 's', 'w']);
    expect(restore(world).snapshot()).toEqual(world.snapshot());
    world.step(20_000);
    for (const id of ['mia', 'otto', 'ada', 'bram']) expect(world.villager(id)?.inventory.wood).toBe(4);
    expect(fires(world)).toHaveLength(1);
  });

  it('uses a fire twelve tiles away without any wood, and falls back when it is thirteen away', () => {
    const world = sketchWorld({ rows, villagers: { mia: [1, 4], otto: [1, 5] } });
    placeFire(world, 13, 4);
    expect(use(world)).toMatchObject({ accepted: true });
    world.cancelTask('mia', 'user');
    world.applyUserEdit({ type: 'removeFeature', x: 13, y: 4 });
    placeFire(world, 14, 4);
    expect(use(world, 'otto')).toMatchObject({ accepted: false, code: 'missing_resources' });
  });

  it.each(['finish', 'cancel', 'rain', 'storm', 'move', 'remove', 'carry'] as const)(
    'restores a temporary fire, pays once, and removes it on %s', (outcome) => {
      const original = withWood(sketchWorld({ rows, villagers: { mia: [5, 5] } }));
      expect(use(original)).toMatchObject({ accepted: true });
      runUntil(original, () => performing(original));
      expect(original.villager('mia')).toMatchObject({ x: 5, y: 5, facing: 's', inventory: { wood: 2 } });
      expect(fires(original)).toEqual([expect.objectContaining({ x: 5, y: 6, kind: 'campfire' })]);

      const world = restore(original);
      expect(world.snapshot()).toEqual(original.snapshot());
      if (outcome === 'finish') world.step(20_000);
      else if (outcome === 'cancel') world.cancelTask('mia', 'user');
      else if (outcome === 'rain' || outcome === 'storm') world.setWeather(outcome);
      else if (outcome === 'move') world.applyUserEdit({ type: 'moveFeature', from: { x: 5, y: 6 }, to: { x: 8, y: 6 } });
      else if (outcome === 'remove') world.applyUserEdit({ type: 'removeFeature', x: 5, y: 6 });
      else world.holdVillager('mia');
      expect(fires(world)).toEqual([]);
      expect(world.villager('mia')?.inventory.wood).toBe(2);
      if (outcome === 'rain' || outcome === 'storm') expect(use(world)).toMatchObject({ accepted: false, reason: expect.stringContaining(outcome) });
    },
  );

  it('refuses a temporary fire surrounded by a building, road, crop and stone', () => {
    const world = withWood(sketchWorld({
      rows: ['.......', '..h....', '.......', '..Y.#..', '...o...', '.......'],
      villagers: { mia: [3, 3] },
    }));
    expect(use(world)).toMatchObject({ accepted: false, reason: expect.stringContaining('no free tile') });
    expect(fires(world)).toEqual([]);
    expect(world.villager('mia')?.inventory.wood).toBe(4);
  });

  it('chooses another side when the tile ahead is a road, and still faces the fire', () => {
    const world = withWood(sketchWorld({ rows: ['.....', '.....', '..#..', '.....'], villagers: { mia: [2, 1] } }));
    const seen = watch(world);
    expect(use(world)).toMatchObject({ accepted: true });
    runUntil(world, () => performing(world));
    expect(seen.bad).toEqual([]);
    expect(fires(world)[0]).not.toMatchObject({ x: 2, y: 2 });
  });

  it('lets guests finish with the host and refuses new guests when it is about to go out', () => {
    const world = withWood(sketchWorld({ rows, villagers: { mia: [5, 5], otto: [8, 6], ada: [10, 10] } }));
    const seen = watch(world);
    expect(use(world)).toMatchObject({ accepted: true });
    runUntil(world, () => performing(world));
    expect(use(world, 'otto')).toMatchObject({ accepted: true });
    runUntil(world, () => performing(world, 'otto'));
    world.step(16_000);
    expect(use(world, 'ada')).toMatchObject({ accepted: false, reason: expect.stringContaining('too soon') });
    runUntil(world, () => world.villager('mia')?.task === null);
    expect(world.villager('otto')).toMatchObject({ task: null, inventory: { wood: 4 } });
    expect(seen.bad).toEqual([]);
    expect(fires(world)).toEqual([]);
  });

  it('loads a pre-campfire snapshot without inventing a feature or changing a short bench', () => {
    const world = sketchWorld({ rows, villagers: { mia: [1, 1] } });
    world.applyUserEdit({ type: 'placeFeature', kind: 'bench', x: 4, y: 4 });
    const saved = world.snapshot();
    const old = { ...saved, version: 2, features: saved.features.map((feature) => ({ ...feature, w: 1 })) };
    const loaded = World.restore(old);
    expect(loaded.restoreReport()).toEqual([]);
    expect(fires(loaded)).toEqual([]);
    expect(loaded.map.featureAt(4, 4)).toMatchObject({ w: 1, h: 1, kind: 'bench' });
    expect(loaded.submitIntent({ villagerId: 'mia', actionId: 'sit_bench', source: 'user' })).toMatchObject({ accepted: true });
  });
});
