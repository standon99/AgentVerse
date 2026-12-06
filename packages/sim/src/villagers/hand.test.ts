import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../events.js';
import { sketchWorld, type SketchOptions } from '../testing/sketch-world.js';
import { World } from '../world.js';

const FIELD: SketchOptions = {
  rows: [
    '..........',
    '..T.......',
    '..........',
    '..........',
    '..........',
  ],
  villagers: { mia: [0, 0], otto: [6, 3], ada: [8, 4] },
};

describe("the user's hand", () => {
  it('holding cancels the task, stops the walk and locks the villager against everyone', () => {
    const world = sketchWorld(FIELD);
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'tile', x: 9, y: 0 }, source: 'user' }).accepted).toBe(true);
    world.step(600);
    expect(world.holdVillager('mia')).toEqual({ ok: true });
    const mia = world.villager('mia');
    expect(mia?.task).toBeNull();
    expect(mia?.next).toBeNull();
    expect(mia?.busy).toEqual({ reason: 'being carried by the user' });
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['taskEnded', 'movementStopped', 'villagerHeld']));
    for (const source of ['user', 'director', 'autonomy'] as const) {
      expect(world.submitIntent({ villagerId: 'mia', actionId: 'rest', source })).toMatchObject({ accepted: false, code: 'villager_busy' });
    }
    // Nor can anyone pull a held villager into a chat.
    expect(world.submitIntent({ villagerId: 'otto', actionId: 'chat', target: { type: 'villager', villagerId: 'mia' }, source: 'user' })).toMatchObject({ accepted: false });
  });

  it('places only a held villager, only on open dry tiles nobody stands on, and reports who is near', () => {
    const world = sketchWorld(FIELD);
    expect(world.placeVillager('mia', 5, 3)).toMatchObject({ ok: false, reason: expect.stringContaining('picked up') });
    world.holdVillager('mia');
    expect(world.placeVillager('mia', 2, 1)).toMatchObject({ ok: false }); // the tree
    expect(world.placeVillager('mia', 6, 3)).toMatchObject({ ok: false, reason: expect.stringContaining('Otto') });
    expect(world.placeVillager('mia', 40, 1)).toMatchObject({ ok: false, reason: expect.stringContaining('off the map') });
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    expect(world.placeVillager('mia', 7, 4)).toEqual({ ok: true, at: { x: 7, y: 4 }, nearby: ['ada', 'otto'] });
    expect(world.villager('mia')).toMatchObject({ x: 7, y: 4, next: null });
    expect(events).toEqual([{ type: 'villagerPlaced', timeMs: 0, villagerId: 'mia', from: { x: 0, y: 0 }, at: { x: 7, y: 4 }, nearby: ['ada', 'otto'] }]);
  });

  it('finds the nearest tile it could be put down on', () => {
    const world = sketchWorld(FIELD);
    world.holdVillager('mia');
    expect(world.placeableNear('mia', 2, 1, 2)).toEqual({ x: 2, y: 0 });
    expect(world.placeableNear('mia', 7, 4, 0)).toEqual({ x: 7, y: 4 });
    expect(world.placeableNear('mia', 6, 3, 0)).toBeNull();
  });

  it('refuses water', () => {
    const world = World.generate({ seed: 3, villagerCount: 2 });
    const id = world.villagers()[0]?.id ?? '';
    let wet: { x: number; y: number } | undefined;
    for (let y = 0; y < world.map.height && !wet; y++) for (let x = 0; x < world.map.width && !wet; x++) if (world.map.waterAt(x, y) === 1) wet = { x, y };
    if (!wet) throw new Error('seed 3 has a stream');
    world.holdVillager(id);
    expect(world.placeVillager(id, wet.x, wet.y)).toMatchObject({ ok: false });
  });

  it('after release, village life picks it up again from the new tile', () => {
    const world = sketchWorld({ ...FIELD, autonomy: true });
    world.holdVillager('mia');
    world.step(10_000);
    expect(world.villager('mia')?.task).toBeNull();
    world.placeVillager('mia', 5, 2);
    world.releaseVillager('mia');
    expect(world.villager('mia')?.busy).toBeNull();
    world.step(10_000);
    expect(world.villager('mia')?.activity).not.toBe('held by the user');
  });

  it('is not saved: a restored world has nobody held, but keeps where they were put', () => {
    const world = sketchWorld(FIELD);
    world.holdVillager('mia');
    world.placeVillager('mia', 4, 4);
    const restored = World.restore(JSON.parse(JSON.stringify(world.snapshot())) as unknown);
    expect(restored.villager('mia')).toMatchObject({ x: 4, y: 4, busy: null });
  });

  it('renames, cleaning the name, and what it does is reported under the new one', () => {
    const world = sketchWorld(FIELD);
    expect(world.renameVillager('mia', '  Mia   the Bold ')).toEqual({ ok: true });
    expect(world.villager('mia')?.name).toBe('Mia the Bold');
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'rest', source: 'user' })).toMatchObject({ summary: expect.stringContaining('Mia the Bold') });
    expect(world.renameVillager('mia', '   ')).toMatchObject({ ok: false });
    expect(world.renameVillager('zed', 'Zed')).toMatchObject({ ok: false });
    const restored = World.restore(JSON.parse(JSON.stringify(world.snapshot())) as unknown);
    expect(restored.villager('mia')?.name).toBe('Mia the Bold');
  });

  it('stays deterministic: the same picks, drops and steps give the same world', () => {
    const run = (): string => {
      const world = World.generate({ seed: 11, villagerCount: 6 });
      const id = world.villagers()[2]?.id ?? '';
      world.step(20_000);
      world.holdVillager(id);
      const spot = world.placeableNear(id, 10, 10, 5);
      if (spot) world.placeVillager(id, spot.x, spot.y);
      world.releaseVillager(id);
      world.step(60_000);
      return JSON.stringify(world.snapshot());
    };
    expect(run()).toBe(run());
  });
});
