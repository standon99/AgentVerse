import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../events.js';
import { runUntil, sketchWorld, type SketchOptions } from '../testing/sketch-world.js';
import { World } from '../world.js';

/** Rewrites state through a snapshot, the only door into it: what villagers carry, what a storehouse holds. */
function withState(world: World, edit: { inventory?: Record<string, Record<string, number>>; stock?: Record<string, Record<string, number>> }): World {
  const s = world.snapshot();
  return World.restore(
    JSON.parse(JSON.stringify({ ...s, villagers: s.villagers.map((v) => ({ ...v, inventory: edit.inventory?.[v.id] ?? v.inventory })), stock: edit.stock ?? s.stock })),
  );
}

const YARD: SketchOptions = {
  rows: ['..T.T.........', '..............', '..............', '.o.o..........', '..............', '..............', '..............', '..............'],
  villagers: { mia: [6, 3], otto: [8, 5] },
};

/** A stream with a rock closing its source: north and south banks are cut off from each other. */
const STREAM: SketchOptions = {
  rows: ['..............', '..............', '..............', 'oS............', '..............', '..............', '..............', '..............'],
  elevation: ['99999999999999', '99999999999999', '99999999999999', '98765432100000', '99999999999999', '99999999999999', '99999999999999', '99999999999999'],
  villagers: { mia: [3, 1], otto: [3, 6] },
};

function storehouseAt(world: World, x: number, y: number): string {
  expect(world.applyUserEdit({ type: 'placeFeature', x, y, kind: 'storehouse' })).toEqual({ ok: true });
  const f = world.features().find((g) => g.kind === 'storehouse' && g.x === x && g.y === y);
  if (f === undefined) throw new Error('no storehouse');
  return f.id;
}

const finished = (events: SimEvent[], actionId: string): number => events.filter((e) => e.type === 'actionFinished' && e.actionId === actionId).length;

describe('the store action', () => {
  it('brings all unreserved items to a storehouse and says so', () => {
    const base = sketchWorld(YARD);
    const id = storehouseAt(base, 9, 1);
    const world = withState(base, { inventory: { mia: { wood: 10, stone: 6, berries: 5 } } });
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'store', source: 'user' })).toMatchObject({ accepted: true });
    runUntil(world, () => world.villager('mia')?.task === null);
    expect(world.villager('mia')?.inventory).toEqual({});
    expect(world.storehouses()).toEqual([{ id, at: { x: 9, y: 1 }, stock: { wood: 10, stone: 6, berries: 5 } }]);
    const stored = events.find((e) => e.type === 'stockChanged');
    expect(stored).toMatchObject({ change: 'stored', featureId: id, items: { wood: 10, stone: 6, berries: 5 }, stock: { wood: 10, stone: 6, berries: 5 }, summary: expect.stringContaining('stored at the storehouse at 9,1') });
    expect(events).toContainEqual(expect.objectContaining({ type: 'actionFinished', actionId: 'store', summary: expect.stringContaining('stored 10 wood, 6 stone, 5 berries') }));
  });

  it('is refused with empty hands or no storehouse and accepts light loads', () => {
    const base = sketchWorld(YARD);
    const none = withState(base, { inventory: { mia: { wood: 9 } } });
    expect(none.submitIntent({ villagerId: 'mia', actionId: 'store', source: 'user' })).toMatchObject({ accepted: false, reason: expect.stringContaining('no finished storehouse') });
    storehouseAt(base, 9, 1);
    const light = withState(base, { inventory: { mia: { wood: 4, stone: 2 } } });
    expect(base.submitIntent({ villagerId: 'mia', actionId: 'store', source: 'user' })).toMatchObject({ accepted: false, code: 'precondition', reason: expect.stringContaining('nothing to put away') });
    expect(light.submitIntent({ villagerId: 'mia', actionId: 'store', source: 'user' })).toMatchObject({ accepted: true });
  });

  it('goes to the nearest storehouse that can be reached, not one across the water', () => {
    const base = sketchWorld(STREAM);
    storehouseAt(base, 3, 4); // close, but on the far bank
    const far = storehouseAt(base, 9, 0);
    const world = withState(base, { inventory: { mia: { stone: 9 } } });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'store', source: 'user' })).toMatchObject({ accepted: true });
    runUntil(world, () => world.villager('mia')?.task === null);
    expect(world.storehouses().find((s) => s.id === far)?.stock).toEqual({ stone: 9 });
  });

  it('is offered to scripted life and the user, but not listed for the director', () => {
    const world = sketchWorld(YARD);
    expect(world.catalog.get('store')).toMatchObject({ notForDirector: true });
    expect(world.describeActions().actions.map((a) => a.id)).not.toContain('store');
    expect(world.describeActions().actions.map((a) => a.id)).not.toContain('construct');
    const base = sketchWorld({ ...YARD, autonomy: true });
    const id = storehouseAt(base, 9, 1);
    const busy = withState(base, { inventory: { mia: { wood: 12 }, otto: { stone: 11 } } });
    busy.step(3 * 60_000);
    // Nobody had anything else worth doing: both put their surplus away.
    const held = busy.storehouses().find((s) => s.id === id)?.stock ?? {};
    expect((held['wood'] ?? 0) + (held['stone'] ?? 0)).toBeGreaterThan(0);
  });
});

describe('supplying a construction site from a storehouse', () => {
  it('a villager takes what the site lacks from the storehouse, walks it to the site and builds', () => {
    const base = sketchWorld(YARD);
    const id = storehouseAt(base, 11, 1);
    const world = withState(base, { stock: { [id]: { wood: 8, stone: 4 } } });
    world.setMode('survival');
    expect(world.place({ placeable: 'hut', at: { x: 2, y: 5 }, source: 'director' })).toMatchObject({ accepted: true });
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    const r = world.submitIntent({ villagerId: 'mia', actionId: 'construct', source: 'user' });
    expect(r).toMatchObject({ accepted: true });
    // She heads for the storehouse first, far from the site she was sent to.
    world.step(1000);
    expect(world.villager('mia')?.x).toBeGreaterThan(6);
    runUntil(world, () => world.villager('mia')?.task === null);
    const took = events.find((e) => e.type === 'stockChanged' && e.change === 'taken');
    expect(took).toMatchObject({ featureId: id, items: { wood: 6, stone: 2 }, stock: { wood: 2, stone: 2 } });
    expect(world.sites()[0]?.site?.delivered).toEqual({ wood: 6, stone: 2 });
    expect(world.villager('mia')?.inventory).toEqual({});
    // Everything else is work: carry on until it stands.
    for (let i = 0; i < 8 && world.sites().length > 0; i++) {
      world.submitIntent({ villagerId: 'mia', actionId: 'construct', source: 'user' });
      runUntil(world, () => world.villager('mia')?.task === null);
    }
    expect(world.features().some((f) => f.kind === 'hut')).toBe(true);
    expect(world.storehouses()[0]?.stock).toEqual({ wood: 2, stone: 2 });
  });

  it('first uses what it carries, then takes only the rest, up to its room', () => {
    const base = sketchWorld(YARD);
    const id = storehouseAt(base, 11, 1);
    const world = withState(base, { inventory: { mia: { wood: 4 } }, stock: { [id]: { wood: 20, stone: 20 } } });
    world.setMode('survival');
    world.place({ placeable: 'hut', at: { x: 2, y: 5 }, source: 'director' });
    world.submitIntent({ villagerId: 'mia', actionId: 'construct', source: 'user' });
    runUntil(world, () => world.villager('mia')?.task === null);
    // The hut needs 6 wood and 2 stone: 4 wood were already in her arms, so 2 wood and 2 stone come out.
    expect(world.storehouses()[0]?.stock).toEqual({ wood: 18, stone: 18 });
    expect(world.sites()[0]?.site?.delivered).toEqual({ wood: 6, stone: 2 });
  });

  it('a stone keep needs more than anyone can carry: several trips, and the stock runs down', () => {
    const base = sketchWorld({ ...YARD, rows: YARD.rows.map((r) => r.replace(/[To]/g, '.')) });
    const id = storehouseAt(base, 11, 1);
    const world = withState(base, { stock: { [id]: { wood: 10, stone: 30 } } });
    world.setMode('survival');
    expect(world.place({ placeable: 'stone_keep', at: { x: 2, y: 3 }, source: 'director' })).toMatchObject({ accepted: true });
    for (let i = 0; i < 40 && world.sites().length > 0; i++) {
      world.submitIntent({ villagerId: 'mia', actionId: 'construct', source: 'user' });
      runUntil(world, () => world.villager('mia')?.task === null, 600_000);
    }
    expect(world.features().some((f) => f.kind === 'stone_keep')).toBe(true);
    expect(world.storehouses()[0]?.stock).toEqual({});
  });

  it('scripted life builds from the stockpile without felling a tree or quarrying a rock', () => {
    const base = sketchWorld({ ...YARD, autonomy: true });
    const id = storehouseAt(base, 11, 1);
    const world = withState(base, { stock: { [id]: { wood: 10, stone: 6 } } });
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    world.setMode('survival');
    world.place({ placeable: 'hut', at: { x: 2, y: 5 }, source: 'director' });
    runUntil(world, () => world.sites().length === 0, 10 * 60_000);
    expect(world.features().some((f) => f.kind === 'hut')).toBe(true);
    expect(finished(events, 'chop_tree')).toBe(0);
    expect(finished(events, 'gather_stone')).toBe(0);
    expect(events.some((e) => e.type === 'stockChanged' && e.change === 'taken')).toBe(true);
  });

  it('what the storehouse lacks is gathered from nature as before', () => {
    const base = sketchWorld({ ...YARD, autonomy: true });
    const id = storehouseAt(base, 11, 1);
    const world = withState(base, { stock: { [id]: { wood: 3 } } });
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    world.setMode('survival');
    world.place({ placeable: 'hut', at: { x: 2, y: 5 }, source: 'director' });
    runUntil(world, () => world.sites().length === 0, 30 * 60_000);
    expect(world.features().some((f) => f.kind === 'hut')).toBe(true);
    expect(world.storehouses()[0]?.stock['wood']).toBeUndefined();
    // The stone had to be quarried; only three wood were in store, so some wood was cut too.
    expect(finished(events, 'gather_stone')).toBeGreaterThan(0);
    expect(finished(events, 'chop_tree')).toBeGreaterThan(0);
  });

  it('with no storehouse nothing changes: a site still needs carried materials', () => {
    const world = sketchWorld(YARD);
    world.setMode('survival');
    world.place({ placeable: 'well', at: { x: 9, y: 1 }, source: 'director' });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'construct', source: 'user' })).toMatchObject({ accepted: false, code: 'precondition', reason: expect.stringContaining('4 stone') });
  });

  it('a storehouse with nothing the site needs changes nothing either', () => {
    const base = sketchWorld(YARD);
    const id = storehouseAt(base, 11, 1);
    const world = withState(base, { stock: { [id]: { seeds: 9 } } });
    world.setMode('survival');
    world.place({ placeable: 'well', at: { x: 9, y: 4 }, source: 'director' });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'construct', source: 'user' })).toMatchObject({ accepted: false, code: 'precondition' });
  });
});

describe('what a storehouse holds', () => {
  it('is saved with the world, travels with a moved storehouse, and shows in the digest', () => {
    const base = sketchWorld(YARD);
    const id = storehouseAt(base, 9, 1);
    const world = withState(base, { stock: { [id]: { wood: 12, stone: 3 } } });
    expect(world.digest()).toContain(`Storehouse ${id}@9,1: wood 12, stone 3`);
    const again = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
    expect(again.snapshot().stock).toEqual({ [id]: { wood: 12, stone: 3 } });
    expect(again.storehouses()).toEqual(world.storehouses());
    expect(world.applyUserEdit({ type: 'moveFeature', from: { x: 9, y: 1 }, to: { x: 9, y: 5 } })).toEqual({ ok: true });
    expect(world.storehouses()).toEqual([{ id, at: { x: 9, y: 5 }, stock: { wood: 12, stone: 3 } }]);
    expect(world.digest()).toContain(`Storehouse ${id}@9,5`);
  });

  it('an empty storehouse is a short line too, and a site is not a storehouse yet', () => {
    const world = sketchWorld(YARD);
    expect(world.digest()).not.toContain('Storehouse');
    world.setMode('survival');
    world.place({ placeable: 'storehouse', at: { x: 9, y: 1 }, source: 'director' });
    expect(world.digest()).not.toContain('Storehouse f');
    world.completeConstructionNow();
    expect(world.digest()).toMatch(/Storehouse f\d+@9,1: empty/);
  });

  it('is lost, and the event says so, when the storehouse is removed', () => {
    const base = sketchWorld(YARD);
    const id = storehouseAt(base, 9, 1);
    const world = withState(base, { stock: { [id]: { wood: 8, stone: 3 } } });
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    expect(world.applyUserEdit({ type: 'removeFeature', x: 10, y: 2 })).toEqual({ ok: true });
    const lost = events.find((e) => e.type === 'stockChanged');
    expect(lost).toMatchObject({
      change: 'lost',
      featureId: id,
      at: { x: 9, y: 1 },
      items: { wood: 8, stone: 3 },
      stock: {},
      summary: 'The storehouse at 9,1 was removed; its 8 wood and 3 stone were lost',
    });
    // The building goes first, then the word that its contents went with it.
    expect(events.findIndex((e) => e.type === 'featureChanged')).toBeLessThan(events.findIndex((e) => e.type === 'stockChanged'));
    expect(world.snapshot().stock).toEqual({});
    expect(world.storehouses()).toEqual([]);
    // Nothing comes back to the villagers or the ground.
    expect(world.villagers().every((v) => Object.keys(v.inventory).length === 0)).toBe(true);
  });

  it('is lost the same way when the user builds something else over it', () => {
    const base = sketchWorld(YARD);
    const id = storehouseAt(base, 9, 1);
    const world = withState(base, { stock: { [id]: { wood: 2 } } });
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    world.applyUserEdit({ type: 'placeFeature', x: 9, y: 1, kind: 'tavern' });
    expect(events).toContainEqual(expect.objectContaining({ type: 'stockChanged', change: 'lost', summary: 'The storehouse at 9,1 was removed; its 2 wood was lost' }));
  });

  it('a storehouse that was empty reports nothing when it goes', () => {
    const world = sketchWorld(YARD);
    storehouseAt(world, 9, 1);
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    world.applyUserEdit({ type: 'removeFeature', x: 9, y: 1 });
    expect(events.some((e) => e.type === 'stockChanged')).toBe(false);
  });

  it('is deterministic: the same world and the same calls give the same stock', () => {
    const run = (): string => {
      const world = World.generate({ seed: 21, villagerCount: 8 });
      const anchor = world.villagers()[0]?.id ?? '';
      world.place({ placeable: 'storehouse', near: anchor, source: 'user' });
      world.completeConstructionNow();
      world.place({ placeable: 'hut', near: anchor, source: 'user' });
      world.place({ placeable: 'well', near: anchor, source: 'user' });
      world.step(20 * 60_000);
      return JSON.stringify(world.snapshot());
    };
    expect(run()).toBe(run());
  });
});
