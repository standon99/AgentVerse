import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../events.js';
import { runUntil, sketchWorld, type SketchOptions } from '../testing/sketch-world.js';
import { World } from '../world.js';

/** Rewrites villagers' inventories through a snapshot, the only door into state. */
function withInventory(world: World, inv: Record<string, Record<string, number>>): World {
  const s = world.snapshot();
  return World.restore(JSON.parse(JSON.stringify({ ...s, villagers: s.villagers.map((v) => ({ ...v, inventory: inv[v.id] ?? v.inventory })) })));
}

const YARD: SketchOptions = {
  rows: ['..T.T.T.....', '............', '............', '............', '.o.o........', '............', '""""........', '""""........'],
  villagers: { mia: [6, 3], otto: [8, 5] },
};

describe('construction', () => {
  it('construct: brings what the villager carries, then works the site until it becomes the real thing', () => {
    const world = withInventory(sketchWorld({ ...YARD, mode: 'survival' }), { mia: { wood: 6, stone: 2 } });
    const r = world.place({ placeable: 'hut', at: { x: 9, y: 1 }, source: 'user' });
    expect(r.accepted).toBe(true);
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    for (let i = 0; i < 8 && world.sites().length > 0; i++) {
      expect(world.submitIntent({ villagerId: 'mia', actionId: 'construct', source: 'user' })).toMatchObject({ accepted: true });
      runUntil(world, () => world.villager('mia')?.task === null);
    }
    expect(world.sites()).toHaveLength(0);
    const hut = world.features().find((f) => f.kind === 'hut');
    expect(hut).toMatchObject({ x: 9, y: 1, w: 2, h: 2, placedBy: 'user' });
    expect(world.villager('mia')?.inventory).toEqual({});
    expect(events.filter((e) => e.type === 'siteProgress').length).toBeGreaterThanOrEqual(5);
    expect(events).toContainEqual(expect.objectContaining({ type: 'siteCompleted', placeable: 'hut', placedBy: 'user' }));
    // The finished hut blocks walking.
    expect(world.submitIntent({ villagerId: 'otto', actionId: 'go_to', target: { type: 'tile', x: 10, y: 2 }, source: 'user' })).toMatchObject({ accepted: true });
    world.step(30_000);
    expect(world.villager('otto')).not.toMatchObject({ x: 10, y: 2 });
  });

  it('construct is refused to a villager carrying nothing a site lacks', () => {
    const world = sketchWorld({ ...YARD, mode: 'survival' });
    world.place({ placeable: 'well', at: { x: 9, y: 1 }, source: 'user' });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'construct', source: 'user' })).toMatchObject({ accepted: false, code: 'precondition', reason: expect.stringContaining('4 stone') });
  });

  it('scripted life alone gathers materials and builds what was placed: a town rises', () => {
    const world = World.generate({ seed: 3, villagerCount: 12 });
    const anchor = world.villagers()[0]?.id ?? '';
    const stream = world.landmarks().find((l) => l.kind === 'stream')?.id ?? '';
    const placed = [
      world.place({ placeable: 'hut', near: anchor, source: 'director' }),
      world.place({ placeable: 'farm_plot', near: anchor, source: 'director' }),
      world.place({ placeable: 'well', near: anchor, source: 'director' }),
      world.place({ placeable: 'road', from: anchor, to: stream, source: 'director' }),
      world.place({ placeable: 'fence', around: { x0: 2, y0: 2, x1: 5, y1: 4 }, source: 'director' }),
    ];
    for (const p of placed) expect(p).toMatchObject({ accepted: true });
    const done: string[] = [];
    world.on((e) => {
      if (e.type === 'siteCompleted') done.push(e.placeable);
    });
    for (let m = 0; m < 60 && world.sites().length > 0; m++) world.step(60_000);
    expect(world.sites()).toHaveLength(0);
    const kinds = new Set(world.features().map((f) => f.kind));
    for (const k of ['hut', 'well', 'fence', 'gate']) expect(kinds).toContain(k);
    expect(done).toContain('road');
    // The farm got sown by scripted life once tilled.
    world.step(10 * 60_000);
    expect(world.features().some((f) => f.kind.startsWith('crop_'))).toBe(true);
  });
});

describe('the town hall', () => {
  it('is a stock 4 by 3 housing kind that costs more and takes longer than the storehouse', () => {
    const world = sketchWorld({ mode: 'survival', rows: Array.from({ length: 8 }, () => '............'), villagers: { mia: [0, 7] } });
    const hall = world.placeables.get('town_hall');
    const store = world.placeables.get('storehouse');
    expect(hall).toMatchObject({ category: 'housing', footprint: { w: 4, h: 3 }, becomes: { feature: 'town_hall' }, custom: false });
    expect(hall?.workMs).toBeGreaterThan(store?.workMs ?? Infinity);
    expect(hall?.cost['wood']).toBeGreaterThan(store?.cost['wood'] ?? Infinity);
    expect(world.kinds.features.get('town_hall')).toMatchObject({ footprint: { w: 4, h: 3 }, blocksMovement: true });
    expect(world.place({ placeable: 'town_hall', at: { x: 3, y: 2 }, source: 'user' })).toMatchObject({ accepted: true });
    expect(world.sites()[0]).toMatchObject({ x: 3, y: 2, w: 4, h: 3, site: { becomes: { feature: 'town_hall' } } });
    world.completeConstructionNow();
    expect(world.features().find((f) => f.kind === 'town_hall')).toMatchObject({ x: 3, y: 2, w: 4, h: 3 });
  });
});

describe('farming', () => {
  it('sow, grow through three stages, harvest without using or yielding inventory', () => {
    const world = sketchWorld(YARD);
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'sow', target: { type: 'tile', x: 1, y: 6 }, source: 'user' })).toMatchObject({ accepted: true });
    runUntil(world, () => world.villager('mia')?.task === null);
    expect(world.map.featureAt(1, 6)?.kind).toBe('crop_seedling');
    expect(world.villager('mia')?.inventory).toEqual({});
    expect(world.submitIntent({ villagerId: 'otto', actionId: 'sow', target: { type: 'tile', x: 6, y: 6 }, source: 'user' })).toMatchObject({ accepted: false, code: 'target_unsuitable' });
    world.setWeather('clear', 60 * 60_000);
    runUntil(world, () => world.map.featureAt(1, 6)?.kind === 'crop_growing', 4 * 60_000);
    runUntil(world, () => world.map.featureAt(1, 6)?.kind === 'crop_ripe', 5 * 60_000);
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'harvest', source: 'user' })).toMatchObject({ accepted: true });
    runUntil(world, () => world.villager('mia')?.task === null);
    expect(world.villager('mia')?.inventory).toEqual({});
    expect(world.map.featureAt(1, 6)).toBeUndefined();
  });

  it('rain makes crops grow faster', () => {
    const timed = (weather: 'clear' | 'rain'): number => {
      const world = sketchWorld(YARD);
      world.setWeather(weather, 60 * 60_000);
      world.submitIntent({ villagerId: 'mia', actionId: 'sow', target: { type: 'tile', x: 1, y: 6 }, source: 'user' });
      runUntil(world, () => world.map.featureAt(1, 6)?.kind === 'crop_seedling');
      return runUntil(world, () => world.map.featureAt(1, 6)?.kind === 'crop_ripe', 20 * 60_000);
    };
    const dry = timed('clear');
    const wet = timed('rain');
    expect(wet).toBeLessThan(dry * 0.65);
  });
});

describe('the user rearranging the map', () => {
  it('drags a tree, a rock and a whole hut by any of its tiles; refuses overlaps and water', () => {
    const world = sketchWorld({ ...YARD, rows: [...YARD.rows.slice(0, 2), '.........h..', ...YARD.rows.slice(3)] });
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    expect(world.applyUserEdit({ type: 'moveFeature', from: { x: 2, y: 0 }, to: { x: 2, y: 2 } })).toEqual({ ok: true });
    expect(world.map.featureAt(2, 2)?.kind).toBe('tree');
    expect(world.map.featureAt(2, 0)).toBeUndefined();
    expect(world.map.featureAt(2, 2)?.placedBy).toBe('user');
    // Grab the hut by its bottom-right tile; it moves as a whole, anchored at the target.
    expect(world.applyUserEdit({ type: 'moveFeature', from: { x: 10, y: 3 }, to: { x: 0, y: 1 } })).toEqual({ ok: true });
    expect(world.features().find((f) => f.kind === 'hut')).toMatchObject({ x: 0, y: 1, w: 2, h: 2 });
    expect(world.map.featureAt(1, 2)?.kind).toBe('hut');
    expect(world.map.featureAt(10, 3)).toBeUndefined();
    expect(world.applyUserEdit({ type: 'moveFeature', from: { x: 0, y: 1 }, to: { x: 1, y: 3 } })).toMatchObject({ ok: false, reason: expect.stringContaining('rock') });
    expect(world.applyUserEdit({ type: 'moveFeature', from: { x: 0, y: 1 }, to: { x: 11, y: 7 } })).toMatchObject({ ok: false, reason: expect.stringContaining('fit') });
    expect(events.filter((e) => e.type === 'featureMoved')).toHaveLength(2);
  });

  it('a feature dropped on a villager moves the villager aside; place and remove work for multi-tile kinds', () => {
    const world = sketchWorld(YARD);
    expect(world.applyUserEdit({ type: 'placeFeature', x: 5, y: 2, kind: 'storehouse' })).toEqual({ ok: true });
    const store = world.map.featureAt(6, 3);
    expect(store).toMatchObject({ kind: 'storehouse', x: 5, y: 2, w: 3, h: 2 });
    const mia = world.villager('mia');
    expect(world.map.featureAt(mia?.x ?? 0, mia?.y ?? 0)).toBeUndefined();
    expect(world.applyUserEdit({ type: 'removeFeature', x: 7, y: 3 })).toEqual({ ok: true });
    expect(world.features().some((f) => f.kind === 'storehouse')).toBe(false);
  });
});

describe('a town mid-build saves and restores exactly', () => {
  it('sites with materials delivered, crops growing and a storm overhead continue identically after a restore', () => {
    const world = World.generate({ seed: 'save-town', villagerCount: 12 });
    const a = world.villagers()[0]?.id ?? '';
    world.registerCustomKind({ id: 'custom:flag', title: 'Flag', description: 'A flag.', category: 'decoration', footprint: { w: 1, h: 2 }, blocksMovement: false, build: { instant: false, cost: { wood: 1 }, workSeconds: 5 } });
    for (const p of [
      { placeable: 'farm_plot', near: a },
      { placeable: 'hut', near: a },
      { placeable: 'road', from: a, to: world.landmarks().find((l) => l.kind === 'forest')?.id ?? a },
      { placeable: 'custom:flag', near: a },
    ]) world.place({ ...p, source: 'director' });
    world.step(6 * 60_000);
    world.setWeather('storm', 90_000);
    world.step(20_000);
    expect(world.sites().length + world.features().filter((f) => f.kind.startsWith('crop_')).length).toBeGreaterThan(0);
    const restored = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
    expect(JSON.stringify(restored.snapshot())).toBe(JSON.stringify(world.snapshot()));
    const before: SimEvent[] = [];
    const after: SimEvent[] = [];
    world.on((e) => before.push(e));
    restored.on((e) => after.push(e));
    for (let i = 0; i < 6000; i++) {
      world.step(100);
      restored.step(100);
    }
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
    expect(JSON.stringify(restored.snapshot())).toBe(JSON.stringify(world.snapshot()));
    expect(restored.digest()).toBe(world.digest());
  });
});

it('eight villagers supply and build a mine and keep in a fresh Survival world', () => {
  const world = World.generate({ seed: 3, villagerCount: 8 });
  const start = world.timeMs;
  const centre = world.snapshot().start;
  const gathered = { wood: 0, stone: 0 };
  const finished = new Map<string, number>();
  world.on((event) => {
    if (event.type === 'siteCompleted') finished.set(event.placeable, event.timeMs - start);
    if (event.type !== 'actionFinished') return;
    for (const material of ['wood', 'stone'] as const) {
      const amount = event.summary.match(new RegExp('\\+(\\d+) ' + material))?.[1];
      if (amount) gathered[material] += Number(amount);
    }
  });
  expect(world.mode).toBe('survival');
  expect(world.resources()).toEqual({ wood: 0, stone: 0 });
  for (const placeable of ['mine', 'stone_keep']) {
    const preview = world.previewPlacement({ placeable, near: centre, source: 'user' });
    expect(preview.ok).toBe(true);
    if (!preview.ok) throw new Error(preview.reason);
    expect(world.place({ placeable, at: preview.tiles[0]!, source: 'user' })).toMatchObject({ accepted: true });
  }

  const idleSince = new Map<string, number>();
  let longestIdle = 0;
  while (world.sites().length > 0 && world.timeMs - start < 15 * 60_000) {
    world.step(250);
    const needs = world.sites().flatMap((site) => Object.entries(site.site?.needs ?? {}).filter(([item, amount]) => amount > (site.site?.delivered[item] ?? 0)));
    const held = world.resources();
    const kinds = new Set(world.features().map((feature) => feature.kind));
    const obtainable = needs.some(([item]) => item === 'wood'
      ? held.wood > 0 || kinds.has('tree') || kinds.has('young_tree')
      : held.stone > 0 || kinds.has('mine') || kinds.has('quarry') || kinds.has('rock'));
    for (const villager of world.villagers()) {
      if (!obtainable || villager.busy || villager.task) {
        idleSince.delete(villager.id);
        continue;
      }
      const idle = idleSince.get(villager.id) ?? world.timeMs - 250;
      idleSince.set(villager.id, idle);
      longestIdle = Math.max(longestIdle, world.timeMs - idle);
    }
  }
  expect(world.sites()).toHaveLength(0);
  expect([...finished.keys()]).toEqual(['mine', 'stone_keep']);
  // A villager between two jobs waits for the next planning round; with a sapling to plant after each
  // tree felled, the longest such wait on this seed is just under 13 seconds.
  expect(longestIdle).toBeLessThanOrEqual(15_000);
  expect(gathered.wood).toBeGreaterThanOrEqual(18 + world.resources().wood);
  expect(gathered.stone).toBe(30 + world.resources().stone);
  // Seed 3 took 34 s for the mine and 3 min 37 s for the keep.
  expect(finished.get('mine')).toBeLessThan(2 * 60_000);
  expect(finished.get('stone_keep')).toBeLessThan(15 * 60_000);
});
