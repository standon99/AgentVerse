import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../events.js';
import { runUntil, sketchWorld, type SketchOptions } from '../testing/sketch-world.js';
import type { Needs } from '../villagers/villager.js';
import { World } from '../world.js';
import type { IntentTarget } from './action-types.js';

/** Rewrites a villager's needs or inventory through a snapshot round trip, the only door into state. */
function patched(world: World, id: string, patch: { needs?: Partial<Needs>; inventory?: Record<string, number> }): World {
  const s = world.snapshot();
  const villagers = s.villagers.map((v) =>
    v.id !== id ? v : { ...v, needs: { ...v.needs, ...patch.needs }, inventory: { ...v.inventory, ...patch.inventory } },
  );
  return World.restore(JSON.parse(JSON.stringify({ ...s, villagers })));
}

function act(world: World, actionId: string, target: IntentTarget = { type: 'none' }, villagerId = 'mia') {
  return world.submitIntent({ villagerId, actionId, target, source: 'user' });
}

/** Runs until the villager is idle again and returns the events seen meanwhile. */
function finish(world: World, villagerId = 'mia'): SimEvent[] {
  const events: SimEvent[] = [];
  const off = world.on((e) => events.push(e));
  runUntil(world, () => world.villager(villagerId)?.task === null, 180_000);
  off();
  return events;
}

const kindAt = (world: World, x: number, y: number): string | undefined => world.map.featureAt(x, y)?.kind;

const MEADOW: SketchOptions = {
  rows: [
    '..........',
    '..T.t.,...',
    '..........',
    '..o...b...',
    '..........',
    '..%.......',
    '..........',
  ],
  villagers: { mia: [5, 3], otto: [8, 6] },
};

describe('actions: preconditions and effects', () => {
  it('wander: walks somewhere nearby and eases curiosity', () => {
    const world = patched(sketchWorld(MEADOW), 'mia', { needs: { curiosity: 80 } });
    expect(act(world, 'wander')).toMatchObject({ accepted: true });
    finish(world);
    const mia = world.villager('mia');
    expect(mia?.x !== 5 || mia?.y !== 3).toBe(true);
    expect(mia?.needs.curiosity).toBeLessThan(70);
  });

  it('go_to: reaches a tile, a villager or a landmark', () => {
    const world = sketchWorld(MEADOW);
    expect(act(world, 'go_to', { type: 'tile', x: 9, y: 0 })).toMatchObject({ accepted: true });
    finish(world);
    expect(world.villager('mia')).toMatchObject({ x: 9, y: 0 });
    expect(act(world, 'go_to', { type: 'villager', villagerId: 'otto' })).toMatchObject({ accepted: true });
    finish(world);
    const mia = world.villager('mia');
    expect(Math.max(Math.abs((mia?.x ?? 0) - 8), Math.abs((mia?.y ?? 0) - 6))).toBe(1);
    expect(act(world, 'go_to', { type: 'landmark', landmarkId: 'nowhere_9' })).toMatchObject({ accepted: false, code: 'target_missing' });
  });

  it('rest: stays put and restores energy', () => {
    const world = patched(sketchWorld(MEADOW), 'mia', { needs: { energy: 30 } });
    act(world, 'rest');
    finish(world);
    expect(world.villager('mia')).toMatchObject({ x: 5, y: 3 });
    expect(world.villager('mia')?.needs.energy).toBeGreaterThan(45);
  });

  it('sleep: only at night or when exhausted', () => {
    const day = sketchWorld(MEADOW);
    expect(act(day, 'sleep')).toMatchObject({ accepted: false, code: 'precondition' });
    const tired = patched(day, 'mia', { needs: { energy: 10 } });
    expect(act(tired, 'sleep')).toMatchObject({ accepted: true });
    finish(tired);
    expect(tired.villager('mia')?.needs.energy).toBeGreaterThan(60);
    const night = sketchWorld({ ...MEADOW, clock: { startHour: 23 } });
    expect(act(night, 'sleep')).toMatchObject({ accepted: true });
  });

  it('chat: walks to the other villager, who stops to listen; both feel less lonely', () => {
    let world = patched(sketchWorld(MEADOW), 'mia', { needs: { social: 10 } });
    world = patched(world, 'otto', { needs: { social: 10 } });
    expect(act(world, 'chat', { type: 'villager', villagerId: 'otto' })).toMatchObject({ accepted: true });
    expect(world.villager('otto')?.task?.actionId).toBe('listen');
    finish(world);
    expect(world.villager('mia')?.needs.social).toBeGreaterThan(35);
    expect(world.villager('otto')?.needs.social).toBeGreaterThan(35);
    expect(world.villager('otto')?.task).toBeNull();
    expect(act(world, 'chat', { type: 'villager', villagerId: 'mia' })).toMatchObject({ accepted: false, code: 'target_unsuitable' });
  });

  it('chop_tree: a mature tree becomes a stump and gives 3 wood; young trees and saplings cannot be chopped', () => {
    const world = sketchWorld(MEADOW);
    expect(act(world, 'chop_tree', { type: 'tile', x: 2, y: 1 })).toMatchObject({ accepted: true });
    finish(world);
    expect(kindAt(world, 2, 1)).toBe('stump');
    expect(world.villager('mia')?.inventory['wood']).toBe(3);
    expect(act(world, 'chop_tree', { type: 'tile', x: 4, y: 1 })).toMatchObject({ accepted: false, code: 'target_unsuitable' });
    expect(world.villager('mia')?.inventory['wood']).toBe(3);
    expect(act(world, 'chop_tree', { type: 'tile', x: 6, y: 1 })).toMatchObject({ accepted: false, code: 'target_unsuitable' });
  });

  it('chop_tree: refused when the villager cannot carry more wood', () => {
    const world = patched(sketchWorld(MEADOW), 'mia', { inventory: { wood: 12 } });
    expect(act(world, 'chop_tree', { type: 'tile', x: 2, y: 1 })).toMatchObject({ accepted: false, code: 'precondition' });
  });

  it('plant_sapling: plants on open fertile ground, nowhere else', () => {
    const world = sketchWorld({ ...MEADOW, rows: ['..........', '..T.......', '..::......', '..........'] });
    expect(act(world, 'plant_sapling', { type: 'tile', x: 7, y: 2 })).toMatchObject({ accepted: true });
    finish(world);
    expect(kindAt(world, 7, 2)).toBe('sapling');
    expect(act(world, 'plant_sapling', { type: 'tile', x: 2, y: 1 })).toMatchObject({ accepted: false, code: 'target_unsuitable' });
    expect(act(world, 'plant_sapling', { type: 'tile', x: 2, y: 2 })).toMatchObject({ accepted: false, code: 'target_unsuitable' });
  });

  it('gather_stone: three loads from a rock, then only pebbles remain', () => {
    const world = sketchWorld(MEADOW);
    for (let i = 0; i < 3; i++) {
      expect(act(world, 'gather_stone', { type: 'tile', x: 2, y: 3 })).toMatchObject({ accepted: true });
      finish(world);
    }
    expect(world.villager('mia')?.inventory['stone']).toBe(3);
    expect(kindAt(world, 2, 3)).toBe('pebbles');
  });

  it('forage: picks berries and leaves a bare bush', () => {
    const world = sketchWorld(MEADOW);
    act(world, 'forage');
    finish(world);
    expect(world.villager('mia')?.inventory['berries']).toBe(2);
    expect(kindAt(world, 6, 3)).toBe('bare_bush');
  });

  it('clear_stump: removes the stump for a little wood', () => {
    const world = sketchWorld(MEADOW);
    act(world, 'clear_stump', { type: 'tile', x: 2, y: 5 });
    finish(world);
    expect(kindAt(world, 2, 5)).toBeUndefined();
    expect(world.villager('mia')?.inventory['wood']).toBe(1);
  });

  it('eat: needs food, then turns it into energy', () => {
    const hungry = patched(sketchWorld(MEADOW), 'mia', { needs: { energy: 20 } });
    expect(act(hungry, 'eat')).toMatchObject({ accepted: false, code: 'precondition' });
    const fed = patched(hungry, 'mia', { inventory: { berries: 1 } });
    act(fed, 'eat');
    finish(fed);
    expect(fed.villager('mia')?.inventory['berries']).toBeUndefined();
    expect(fed.villager('mia')?.needs.energy).toBeGreaterThan(40);
  });

  it('celebrate: done on the spot', () => {
    const world = sketchWorld(MEADOW);
    const events = (act(world, 'celebrate'), finish(world));
    expect(events.some((e) => e.type === 'actionStarted' && e.animation === 'cheer')).toBe(true);
    expect(world.villager('mia')).toMatchObject({ x: 5, y: 3 });
  });
});

// The forked gully from the water tests, with villagers. Water goes left at the fork.
const FORK: SketchOptions = {
  rows: ['...........', '.....S.....', '...........', '...........', '...........', '...........', '...........', '...........'],
  elevation: ['99999999999', '99999899999', '99999799999', '99934654999', '99929993999', '99919992999', '99909991999', '99909990999'],
  villagers: { mia: [9, 1], otto: [1, 1] },
};

describe('actions: fishing and dams', () => {
  it('fish: must stand beside water; a dry tile is not a fishing spot', () => {
    const world = sketchWorld(FORK);
    expect(act(world, 'fish', { type: 'tile', x: 9, y: 4 })).toMatchObject({ accepted: false, code: 'target_unsuitable' });
    const events = (act(world, 'fish', { type: 'tile', x: 3, y: 5 }), finish(world));
    const started = events.find((e) => e.type === 'actionStarted');
    const mia = world.villager('mia');
    expect(started).toBeDefined();
    expect(Math.max(Math.abs((mia?.x ?? 0) - 3), Math.abs((mia?.y ?? 0) - 5))).toBe(1);
  });

  it('build_dam: costs wood and stone, and sends the stream down the other branch', () => {
    const poor = sketchWorld(FORK);
    expect(act(poor, 'build_dam', { type: 'tile', x: 4, y: 3 })).toMatchObject({ accepted: false, code: 'missing_resources' });
    const world = patched(poor, 'mia', { inventory: { wood: 3, stone: 1 } });
    expect(act(world, 'build_dam', { type: 'tile', x: 9, y: 4 })).toMatchObject({ accepted: false, code: 'target_unsuitable' });
    expect(world.map.waterAt(3, 6)).toBe(1);
    expect(world.map.waterAt(7, 6)).toBe(0);
    const events = (act(world, 'build_dam', { type: 'tile', x: 4, y: 3 }), finish(world));
    expect(kindAt(world, 4, 3)).toBe('dam');
    expect(world.villager('mia')?.inventory).toEqual({ wood: 1 });
    // The old branch dried, the other one now runs.
    expect(world.map.waterAt(3, 6)).toBe(0);
    expect(world.map.waterAt(7, 6)).toBe(1);
    const water = events.find((e) => e.type === 'waterChanged');
    expect(water?.type === 'waterChanged' && water.changes.length).toBeGreaterThan(5);
    expect(events.find((e) => e.type === 'actionFinished')).toMatchObject({ summary: 'Mia built a dam at 4,3 (-2 wood, -1 stone)' });
  });

  it('remove_dam: takes the dam apart, the water returns, and some wood comes back', () => {
    const world = patched(sketchWorld(FORK), 'mia', { inventory: { wood: 2, stone: 1 } });
    act(world, 'build_dam', { type: 'tile', x: 4, y: 3 });
    finish(world);
    const dam = world.map.featureAt(4, 3);
    expect(act(world, 'remove_dam', { type: 'feature', featureId: dam?.id ?? '' })).toMatchObject({ accepted: true });
    finish(world);
    expect(kindAt(world, 4, 3)).toBeUndefined();
    expect(world.map.waterAt(3, 6)).toBe(1);
    expect(world.map.waterAt(7, 6)).toBe(0);
    expect(world.villager('mia')?.inventory['wood']).toBe(1);
  });

  it('a villager standing where the rerouted water flows is moved to the nearest dry tile', () => {
    const world = patched(sketchWorld(FORK), 'mia', { inventory: { wood: 2, stone: 1 } });
    // Otto waits on the dry right-hand gully, which the dam will flood.
    act(world, 'go_to', { type: 'tile', x: 7, y: 6 }, 'otto');
    runUntil(world, () => world.villager('otto')?.task === null);
    expect(world.villager('otto')).toMatchObject({ x: 7, y: 6 });
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    act(world, 'build_dam', { type: 'tile', x: 4, y: 3 });
    finish(world);
    const otto = world.villager('otto');
    expect(world.map.waterAt(7, 6)).toBe(1);
    expect(world.map.waterAt(otto?.x ?? 0, otto?.y ?? 0)).toBe(0);
    expect(Math.max(Math.abs((otto?.x ?? 0) - 7), Math.abs((otto?.y ?? 0) - 6))).toBe(1);
    expect(events).toContainEqual(expect.objectContaining({ type: 'villagerDisplaced', villagerId: 'otto', from: { x: 7, y: 6 }, reason: 'the water rose' }));
  });
});
