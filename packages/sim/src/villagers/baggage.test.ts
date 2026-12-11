import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../events.js';
import { runUntil, sketchWorld } from '../testing/sketch-world.js';
import { World } from '../world.js';
import { bagLevel } from './baggage.js';

const yard = [
  '......................',
  '..............T.T.....',
  '......................',
  '..............T.T.....',
  '......................',
  '....b.........T.T.....',
  '......................',
  '......................',
];

function village(options: { store?: boolean; cart?: boolean; autonomy?: boolean } = {}): World {
  const world = sketchWorld({ rows: yard, villagers: { ada: [5, 4], emma: [8, 6] }, autonomy: options.autonomy ?? false });
  if (options.store) expect(world.applyUserEdit({ type: 'placeFeature', kind: 'storehouse', x: 1, y: 1 })).toEqual({ ok: true });
  if (options.cart) expect(world.applyUserEdit({ type: 'placeFeature', kind: 'cart', x: 8, y: 3 })).toEqual({ ok: true });
  world.setWeather('clear', 600_000);
  return world;
}

function cartOf(world: World, id = 'ada') {
  return world.villager(id)?.cart;
}

function stock(world: World) {
  return world.storehouses()[0]?.stock;
}

function totals(world: World): Record<string, number> {
  const villagers = world.villagers();
  const carried = villagers.flatMap((v) => [v.inventory, v.cart?.cartLoad ?? {}]);
  const parked = world.features().flatMap((feature) => feature.cartLoad ? [feature.cartLoad] : []);
  const result: Record<string, number> = {};
  for (const inventory of [...carried, ...parked, ...world.storehouses().map((store) => store.stock)]) {
    for (const [item, amount] of Object.entries(inventory)) result[item] = (result[item] ?? 0) + amount;
  }
  return result;
}

function chop(world: World, id = 'ada', x = 14, y = 3): void {
  expect(world.submitIntent({ actionId: 'chop_tree', villagerId: id, target: { type: 'tile', x, y }, source: 'user' })).toMatchObject({ accepted: true });
}

describe('swag bags', () => {
  it('uses thirds of the carry limits for mixed loads', () => {
    const { kinds } = village();
    expect([{}, { fish: 2 }, { fish: 4 }, { fish: 5 }, { wood: 2, stone: 1 }].map((items) => bagLevel(items as Record<string, number>, kinds))).toEqual([0, 1, 2, 3, 2]);
  });

  it.each([true, false])('keeps foraged berries until it can put them away (storehouse %s)', (store) => {
    const world = village({ store, autonomy: true });
    world.setVillagerBusy('emma', true);
    expect(world.submitIntent({ actionId: 'forage', villagerId: 'ada', source: 'user' })).toMatchObject({ accepted: true });
    runUntil(world, () => totals(world).berries === 2);
    expect(world.villager('ada')?.inventory).toEqual({ berries: 2 });
    if (store) {
      runUntil(world, () => stock(world)?.berries === 2, 60_000);
      expect(world.villager('ada')?.inventory).toEqual({});
    } else {
      world.step(25_000);
      expect(world.villager('ada')?.inventory.berries).toBe(2);
    }
    expect(totals(world).berries).toBe(2);
  });

  it('catches fish, preserves it on loading, and stores exactly the catch', () => {
    const world = sketchWorld({
      rows: ['................', '................', 'S...............', '................', '................', '................'],
      elevation: ['9999999999999999', '9999999999999999', '9876543210000000', '9999999999999999', '9999999999999999', '9999999999999999'],
      villagers: { ada: [4, 1] },
    });
    expect(world.applyUserEdit({ type: 'placeFeature', x: 9, y: 0, kind: 'storehouse' })).toEqual({ ok: true });
    expect(world.submitIntent({ actionId: 'fish', villagerId: 'ada', source: 'user' })).toMatchObject({ accepted: true });
    runUntil(world, () => world.villager('ada')?.task === null);
    expect(totals(world)).toEqual({ fish: 1 });
    const restored = World.restore(world.snapshot());
    expect(restored.villager('ada')?.inventory).toEqual({ fish: 1 });
    expect(restored.submitIntent({ actionId: 'store', villagerId: 'ada', source: 'user' })).toMatchObject({ accepted: true });
    runUntil(restored, () => restored.villager('ada')?.task === null);
    expect(stock(restored)).toEqual({ fish: 1 });
    expect(totals(restored)).toEqual(totals(world));
  });

  it('keeps the materials a construction site still needs', () => {
    const base = village({ store: true });
    base.setMode('survival');
    expect(base.place({ source: 'director', placeable: 'hut', at: { x: 10, y: 5 } })).toMatchObject({ accepted: true });
    const snapshot = base.snapshot();
    const world = World.restore({ ...snapshot, villagers: snapshot.villagers.map((v) => v.id === 'ada'
      ? { ...v, inventory: { wood: 8, stone: 3, fish: 1 } } : v) });
    const before = totals(world);
    expect(world.submitIntent({ actionId: 'store', villagerId: 'ada', source: 'user' })).toMatchObject({ accepted: true });
    runUntil(world, () => world.villager('ada')?.task === null);
    expect(world.villager('ada')?.inventory).toEqual({ wood: 6, stone: 2 });
    expect(stock(world)).toEqual({ wood: 2, stone: 1, fish: 1 });
    expect(totals(world)).toEqual(before);
  });
});

describe('hand carts', () => {
  it('takes one cart, fills with four trees, slows the walk and parks with the same id', () => {
    const world = village({ store: true, cart: true });
    const cart = world.features().find((f) => f.kind === 'cart')!;
    const events: SimEvent[] = [];
    world.on((event) => events.push(event));
    chop(world);
    expect(world.map.featureById(cart.id)).toBeDefined();
    runUntil(world, () => cartOf(world) !== undefined);
    expect(world.map.featureById(cart.id)).toBeUndefined();
    const state = world.snapshot().villagers.find((v) => v.id === 'ada')!;
    expect(state.movement?.stepDurations).toContain(563);
    expect(world.applyUserEdit({ type: 'placeFeature', kind: 'wall', x: state.cart!.x, y: state.cart!.y })).toMatchObject({ ok: false });
    runUntil(world, () => world.villager('ada')?.task?.actionId === 'store');
    expect(cartOf(world)?.cartLoad).toEqual({ wood: 12 });
    expect(totals(world)).toEqual({ wood: 12 });
    runUntil(world, () => stock(world)?.wood === 12);
    expect(cartOf(world)).toBeUndefined();
    expect(world.map.featureById(cart.id)).toMatchObject({ kind: 'cart', w: 2, h: 1, cartLoad: {} });
    const parked = world.map.featureById(cart.id)!;
    const store = world.features().find((feature) => feature.kind === 'storehouse')!;
    const dx = Math.max(store.x - (parked.x + parked.w - 1), parked.x - (store.x + store.w - 1), 0);
    const dy = Math.max(store.y - parked.y, parked.y - (store.y + store.h - 1), 0);
    expect(Math.max(dx, dy)).toBe(1);
    expect(totals(world)).toEqual({ wood: 12 });
    expect(events.filter((event) => event.type === 'actionFinished' && event.actionId === 'chop_tree')).toHaveLength(4);
  });

  it('reserves the cart while walking to it so a second villager gathers by hand', () => {
    const world = village({ store: true, cart: true });
    chop(world);
    chop(world, 'emma', 16, 3);
    runUntil(world, () => world.villager('emma')?.inventory.wood === 3);
    expect(cartOf(world)).toBeDefined();
    expect(cartOf(world, 'emma')).toBeUndefined();
  });

  it.each(['task', 'hand', 'agent'])('parks and splits its load when interrupted by %s', (cause) => {
    const base = village({ store: true, cart: true });
    const snapshot = base.snapshot();
    const world = World.restore({ ...snapshot, villagers: snapshot.villagers.map((v) => v.id === 'ada'
      ? { ...v, inventory: { wood: 7, stone: 2 } } : v) });
    chop(world);
    runUntil(world, () => cartOf(world)?.cartLoad?.wood === 6);
    const before = totals(world);
    if (cause === 'hand') expect(world.holdVillager('ada')).toEqual({ ok: true });
    else if (cause === 'agent') world.setVillagerBusy('ada', true);
    else expect(world.submitIntent({ actionId: 'rest', villagerId: 'ada', source: 'user' })).toMatchObject({ accepted: true });
    expect(cartOf(world)).toBeUndefined();
    expect(world.villager('ada')?.inventory).toEqual({ wood: 8, stone: 2 });
    const parked = world.features().find((f) => f.kind === 'cart');
    expect(parked?.cartLoad).toEqual({ wood: 5 });
    expect(totals(world)).toEqual(before);
    const restored = World.restore(world.snapshot());
    expect(restored.map.featureById(parked!.id)?.cartLoad).toEqual({ wood: 5 });
    restored.setVillagerBusy('ada', false);
    chop(restored, 'ada', 16, 5);
    runUntil(restored, () => cartOf(restored)?.cartLoad?.wood === 5);
    expect(totals(restored)).toEqual(before);
  });

  it('keeps a moving cart and its timing across a snapshot, and accepts an old snapshot', () => {
    const world = village({ store: true, cart: true });
    const old = world.snapshot();
    expect(World.restore(old).snapshot()).toEqual(old);
    chop(world);
    runUntil(world, () => world.villager('ada')?.task?.actionId === 'store' && world.villager('ada')?.next !== null);
    const snapshot = world.snapshot();
    const restored = World.restore(JSON.parse(JSON.stringify(snapshot)));
    expect(restored.snapshot()).toEqual(snapshot);
    world.step(25_000);
    restored.step(25_000);
    expect(restored.snapshot()).toEqual(world.snapshot());
    expect(totals(restored)).toEqual({ wood: 12 });
  });

  it('unloads a partial stone cart when the last reachable rock runs out', () => {
    const world = sketchWorld({ rows: yard.map((row, y) => y === 3 ? row.replace('T.T', 'o..') : row.replaceAll('T', '.')), villagers: { ada: [5, 4] } });
    expect(world.applyUserEdit({ type: 'placeFeature', kind: 'storehouse', x: 1, y: 1 })).toEqual({ ok: true });
    expect(world.applyUserEdit({ type: 'placeFeature', kind: 'cart', x: 8, y: 3 })).toEqual({ ok: true });
    expect(world.submitIntent({ actionId: 'gather_stone', villagerId: 'ada', source: 'user' })).toMatchObject({ accepted: true });
    runUntil(world, () => world.villager('ada')?.task?.actionId === 'store');
    expect(world.map.featureAt(14, 3)?.kind).toBe('pebbles');
    expect(totals(world)).toEqual({ stone: 3 });
    runUntil(world, () => stock(world)?.stone === 3);
    expect(totals(world)).toEqual({ stone: 3 });
  });
});
