import { describe, expect, it } from 'vitest';
import { watch } from '../testing/action-oracle.js';
import { runUntil, sketchWorld, type SketchOptions } from '../testing/sketch-world.js';
import { World } from '../world.js';

const MIN = 60_000;

/** Rewrites state through a snapshot, the only door into it. */
function withInventory(world: World, inv: Record<string, Record<string, number>>): World {
  const s = world.snapshot();
  return World.restore(JSON.parse(JSON.stringify({ ...s, villagers: s.villagers.map((v) => ({ ...v, inventory: inv[v.id] ?? v.inventory })) })));
}

const FIELD: SketchOptions = {
  rows: Array.from({ length: 12 }, () => '.'.repeat(20)),
  villagers: { mia: [1, 1], otto: [18, 10] },
};

/** A stream along row 3 from a spring at (1,3); the rock at (0,3) shuts the way round its source. */
const STREAM: SketchOptions = {
  rows: ['................', '................', '................', 'oS..............', '................', '................', '................', '................'],
  elevation: ['9999999999999999', '9999999999999999', '9999999999999999', '9876543210000000', '9999999999999999', '9999999999999999', '9999999999999999', '9999999999999999'],
  villagers: { mia: [3, 1], otto: [3, 6] },
};

function submit(world: World, villagerId: string, actionId: string, target?: Parameters<World['submitIntent']>[0]['target']): ReturnType<World['submitIntent']> {
  return world.submitIntent({ villagerId, actionId, ...(target !== undefined ? { target } : {}), source: 'user' });
}

function performFully(world: World, villagerId: string): void {
  runUntil(world, () => world.villager(villagerId)?.task === null, 5 * MIN);
}

// ---- Item 9: every action happens where it fits, facing what it works on ----------------------

describe('actions happen at a place that fits them, facing their target', () => {
  it('chopping, clearing, quarrying: squarely beside it (never diagonal), facing it', () => {
    const world = sketchWorld({ ...FIELD, rows: FIELD.rows.map((r, y) => (y === 5 ? '..........T..%..o...' : r)), villagers: { mia: [1, 1], otto: [18, 10] } });
    const seen = watch(world);
    // From the north-west the villager must still end up on an edge of the target, not a corner.
    for (const [id, action, x] of [['mia', 'chop_tree', 10], ['otto', 'gather_stone', 16], ['mia', 'clear_stump', 13]] as const) {
      expect(submit(world, id, action, { type: 'tile', x, y: 5 })).toMatchObject({ accepted: true });
      performFully(world, id);
    }
    expect(seen.bad).toEqual([]);
    expect(seen.started.map((e) => e.actionId)).toEqual(['chop_tree', 'plant_sapling', 'gather_stone', 'clear_stump']);
    for (const e of seen.started.filter((event) => event.actionId !== 'plant_sapling')) expect(['n', 'e', 's', 'w']).toContain(e.facing);
    expect(seen.started[0]?.target).toEqual({ x: 10, y: 5 });
  });

  it('the event carries the facing and the target tile, for the view to draw the tool on the right side', () => {
    const world = sketchWorld({ ...FIELD, rows: FIELD.rows.map((r, y) => (y === 5 ? '..........T.........' : r)) });
    const seen = watch(world);
    submit(world, 'mia', 'chop_tree', { type: 'tile', x: 10, y: 5 });
    runUntil(world, () => seen.started.length > 0);
    const e = seen.started[0];
    expect(e).toMatchObject({ type: 'actionStarted', actionId: 'chop_tree', target: { x: 10, y: 5 }, animation: 'chop' });
    expect(['n', 'e', 's', 'w']).toContain(e?.facing);
    expect(world.villager('mia')?.facing).toBe(e?.facing);
  });

  it('fishing: on a dry bank beside the water, facing it, and not on a bridge, even when starting on one', () => {
    const world = sketchWorld(STREAM);
    world.place({ placeable: 'bridge', at: { x: 8, y: 3 }, source: 'user' });
    world.completeConstructionNow();
    expect(submit(world, 'mia', 'go_to', { type: 'tile', x: 8, y: 3 })).toMatchObject({ accepted: true });
    performFully(world, 'mia');
    expect(world.villager('mia')).toMatchObject({ x: 8, y: 3 });
    const seen = watch(world);
    expect(submit(world, 'mia', 'fish', { type: 'tile', x: 9, y: 3 })).toMatchObject({ accepted: true });
    performFully(world, 'mia');
    expect(seen.bad).toEqual([]);
    const v = world.villager('mia');
    expect(world.map.waterAt(v?.x ?? 0, v?.y ?? 0)).toBe(0);
    expect(world.map.featureAt(v?.x ?? 0, v?.y ?? 0)?.kind).not.toBe('bridge');
    // With no target, the nearest water, from a bank.
    expect(submit(world, 'mia', 'fish')).toMatchObject({ accepted: true });
    performFully(world, 'mia');
    expect(seen.bad).toEqual([]);
    expect(seen.started).toHaveLength(2);
  });

  it('fishing is refused when no bank touches the water tile (deep in a lake)', () => {
    const world = sketchWorld({
      rows: ['.......', '.......', '...S...', '.......', '.......'],
      elevation: ['9999999', '9877789', '9854589', '9877789', '9999999'],
      villagers: { mia: [0, 0] },
    });
    expect(world.map.waterAt(3, 2)).toBeGreaterThan(0);
    const interior = [...Array(7).keys()].flatMap((x) => [...Array(5).keys()].map((y) => ({ x, y }))).find((p) => world.map.waterAt(p.x, p.y) > 0 && [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => world.map.waterAt(p.x + (dx ?? 0), p.y + (dy ?? 0)) > 0));
    if (interior !== undefined) expect(submit(world, 'mia', 'fish', { type: 'tile', ...interior })).toMatchObject({ accepted: false });
  });

  it('sowing, planting and harvesting: beside the tile, facing it, never on it', () => {
    const world = withInventory(sketchWorld({ ...FIELD, rows: FIELD.rows.map((r, y) => (y >= 4 && y <= 6 ? '....""""............' : r)) }), { mia: { seeds: 3 } });
    const seen = watch(world);
    expect(submit(world, 'mia', 'sow', { type: 'tile', x: 6, y: 5 })).toMatchObject({ accepted: true });
    performFully(world, 'mia');
    expect(submit(world, 'mia', 'plant_sapling', { type: 'tile', x: 12, y: 8 })).toMatchObject({ accepted: true });
    performFully(world, 'mia');
    world.step(15 * MIN);
    const ripe = world.features().find((f) => f.kind === 'crop_ripe');
    expect(ripe).toBeDefined();
    expect(submit(world, 'mia', 'harvest', { type: 'tile', x: ripe?.x ?? 0, y: ripe?.y ?? 0 })).toMatchObject({ accepted: true });
    performFully(world, 'mia');
    expect(seen.bad).toEqual([]);
    expect(seen.started.map((e) => e.actionId)).toEqual(['sow', 'plant_sapling', 'harvest']);
  });

  it('building: beside the site\'s footprint, facing it; a dam: on the bank beside the dam tile, facing it', () => {
    // The stream has one level tile upstream, so the dam can raise water here.
    const elevation = STREAM.elevation!.map((row, y) => y === 3 ? '9876533210000000' : row);
    const world = withInventory(sketchWorld({ ...STREAM, elevation, mode: 'survival' }), { mia: { wood: 9, stone: 4 } });
    const seen = watch(world);
    world.place({ placeable: 'hut', at: { x: 8, y: 0 }, source: 'user' });
    expect(submit(world, 'mia', 'construct')).toMatchObject({ accepted: true });
    performFully(world, 'mia');
    const dam = submit(world, 'mia', 'build_dam', { type: 'tile', x: 6, y: 3 });
    expect(dam, JSON.stringify(dam)).toMatchObject({ accepted: true });
    performFully(world, 'mia');
    expect(world.map.featureAt(6, 3)?.kind).toBe('construction_site');
    world.completeConstructionNow();
    expect(world.map.featureAt(6, 3)?.kind).toBe('dam');
    expect(submit(world, 'mia', 'remove_dam', { type: 'tile', x: 6, y: 3 })).toMatchObject({ accepted: true });
    performFully(world, 'mia');
    expect(seen.bad).toEqual([]);
    expect(seen.started.map((e) => e.actionId)).toEqual(['construct', 'build_dam', 'remove_dam']);
  });

  it('chat: the two stand on adjacent tiles, facing each other', () => {
    const world = sketchWorld(FIELD);
    const seen = watch(world);
    expect(submit(world, 'mia', 'chat', { type: 'villager', villagerId: 'otto' })).toMatchObject({ accepted: true });
    performFully(world, 'mia');
    expect(seen.bad).toEqual([]);
    const [mia, otto] = [world.villager('mia'), world.villager('otto')];
    expect(Math.abs((mia?.x ?? 0) - (otto?.x ?? 0)) + Math.abs((mia?.y ?? 0) - (otto?.y ?? 0))).toBe(1);
  });

  it('resting, eating and celebrating: never on a road, a bridge or tilled soil; a villager standing on one steps off first', () => {
    const rows = FIELD.rows.map((r, y) => (y === 5 ? '###########.........' : y === 6 ? '....""""............' : r));
    for (const action of ['rest', 'celebrate']) {
      const world = withInventory(sketchWorld({ ...FIELD, rows }), { mia: { wood: 4, berries: 2 } });
      world.holdVillager('mia');
      world.placeVillager('mia', 5, 5);
      world.releaseVillager('mia');
      const seen = watch(world);
      expect(submit(world, 'mia', action), action).toMatchObject({ accepted: true });
      performFully(world, 'mia');
      expect(seen.started, action).toHaveLength(1);
      expect(seen.bad, action).toEqual([]);
      expect(world.map.groundAt(world.villager('mia')?.x ?? 0, world.villager('mia')?.y ?? 0), action).not.toBe('road');
    }
    // On tilled soil, too.
    const world = sketchWorld({ ...FIELD, rows });
    world.holdVillager('mia');
    world.placeVillager('mia', 5, 6);
    world.releaseVillager('mia');
    const seen = watch(world);
    submit(world, 'mia', 'rest');
    performFully(world, 'mia');
    expect(seen.bad).toEqual([]);
    expect(world.map.groundAt(world.villager('mia')?.x ?? 0, world.villager('mia')?.y ?? 0)).not.toBe('tilled_soil');
  });

  it('where the villager already stands on open ground, it rests on the spot', () => {
    const world = sketchWorld(FIELD);
    const seen = watch(world);
    submit(world, 'mia', 'rest');
    performFully(world, 'mia');
    expect(world.villager('mia')).toMatchObject({ x: 1, y: 1 });
    expect(seen.bad).toEqual([]);
  });

  it('shelter: at the door, the middle of the south side, when it can be stood on; any side if not', () => {
    const world = sketchWorld({ ...FIELD, rows: FIELD.rows.map((r) => r) });
    world.applyUserEdit({ type: 'placeFeature', x: 8, y: 4, kind: 'tavern' });
    const seen = watch(world);
    expect(submit(world, 'mia', 'shelter')).toMatchObject({ accepted: true });
    performFully(world, 'mia');
    expect(seen.bad).toEqual([]);
    expect(world.villager('mia')).toMatchObject({ x: 9, y: 7, facing: 'n' });
    // The door blocked: any tile beside the building will do.
    world.applyUserEdit({ type: 'placeFeature', x: 9, y: 7, kind: 'bench' });
    expect(submit(world, 'otto', 'shelter')).toMatchObject({ accepted: true });
    performFully(world, 'otto');
    expect(seen.bad).toEqual([]);
  });

  it('an action is refused when there is nowhere to stand beside its target', () => {
    const world = sketchWorld({ rows: ['.....', '.TTT.', '.TTT.', '.TTT.', '.....'], villagers: { mia: [0, 0] } });
    // The middle tree is walled in by trees on every side.
    expect(submit(world, 'mia', 'chop_tree', { type: 'tile', x: 2, y: 2 })).toMatchObject({ accepted: false, reason: expect.stringContaining('nowhere to stand') });
  });
});

const everSeen = new Set<string>();

describe('the invariant: over long scripted-life runs every action starts at a fitting place, facing its target', () => {
  it.each([1, 2, 3, 5, 8, 13])('seed %i', (seed) => {
    const world = World.generate({ seed, villagerCount: 10, clock: { startHour: 6 } });
    const anchor = world.villagers()[0]?.id ?? '';
    const stream = world.landmarks().find((l) => l.kind === 'stream' || l.kind === 'pond' || l.kind === 'lake')?.id ?? anchor;
    // Give them things to do: build, farm, sit, read, drink, shop, admire, tend, quarry.
    // What stands from the start, so there is somewhere to sit, drink, shop and admire.
    for (const [placeable, near] of [['well', anchor], ['campfire', anchor], ['bench', anchor], ['bench', anchor], ['market_stall', anchor], ['statue', anchor], ['fountain', anchor], ['quarry', anchor], ['bridge', stream]] as const) {
      world.place({ placeable, near, source: 'director' });
    }
    world.completeConstructionNow();
    for (const species of ['sheep', 'chicken', 'dog', 'duck']) world.place({ placeable: species, near: anchor, source: 'director' });
    // And what has still to be built (and farmed) by the villagers themselves.
    for (const [placeable, near] of [['farm_plot', anchor], ['hut', anchor], ['tavern', anchor], ['lamp_post', anchor]] as const) world.place({ placeable, near, source: 'director' });
    const seen = watch(world);
    for (let t = 0; t < 40 * MIN; t += 5000) {
      world.step(5000);
      if (t === 12 * MIN) world.setWeather('storm', 90_000);
      if (t === 25 * MIN) world.setWeather('rain', 3 * MIN);
    }
    expect(seen.bad).toEqual([]);
    const kinds = new Set(seen.started.map((e) => e.actionId));
    // A varied life was checked, not a handful of idle moments.
    expect(seen.started.length).toBeGreaterThan(150);
    expect(kinds.size).toBeGreaterThanOrEqual(8);
    for (const k of kinds) everSeen.add(k);
  });

  it('across all those runs, the whole range of actions was checked', () => {
    for (const needed of ['chop_tree', 'gather_stone', 'construct', 'chat', 'rest', 'fish', 'sow', 'harvest', 'read', 'sit_bench', 'watch_water', 'tend_animals', 'shelter', 'campfire']) expect(everSeen.has(needed), needed).toBe(true);
  });
});

// ---- Item 11: a quarry ---------------------------------------------------------------------------

describe('a quarry', () => {
  it('is a 2 by 2 infrastructure placeable, 6 wood and 60 s, placed on free dry ground, and blocks walking', () => {
    const world = sketchWorld(FIELD);
    expect(world.placeables.get('quarry')).toMatchObject({ category: 'infrastructure', footprint: { w: 2, h: 2 }, cost: { wood: 6 }, workMs: 60_000, instant: false, becomes: { feature: 'quarry' } });
    world.setMode('survival');
    const kind = world.kinds.features.require('quarry');
    expect(kind).toMatchObject({ blocksMovement: true, footprint: { w: 2, h: 2 } });
    expect(kind.tags).toContain('quarryable');
    expect(world.place({ placeable: 'quarry', at: { x: 6, y: 5 }, source: 'user' })).toMatchObject({ accepted: true, cost: { wood: 6 } });
    expect(world.sites()[0]?.site).toMatchObject({ needs: { wood: 6 }, workTotalMs: 60_000 });
    world.completeConstructionNow();
    expect(world.features().find((f) => f.kind === 'quarry')).toMatchObject({ x: 6, y: 5, w: 2, h: 2 });
    const wet = sketchWorld(STREAM);
    expect(wet.place({ placeable: 'quarry', at: { x: 5, y: 3 }, source: 'user' })).toMatchObject({ accepted: false });
  });

  it('gather_stone takes it as it takes a rock: 1 stone a load, 12 s a load, and it never runs out', () => {
    const world = sketchWorld({ ...FIELD, villagers: { mia: [1, 1], otto: [10, 8] } });
    world.place({ placeable: 'quarry', at: { x: 6, y: 5 }, source: 'user' });
    world.completeConstructionNow();
    const seen = watch(world);
    const quarry = world.features().find((f) => f.kind === 'quarry');
    for (let i = 0; i < 8; i++) {
      expect(submit(world, 'mia', 'gather_stone', { type: 'feature', featureId: quarry?.id ?? '' })).toMatchObject({ accepted: true });
      performFully(world, 'mia');
    }
    expect(world.villager('mia')?.inventory['stone']).toBe(8);
    expect(submit(world, 'mia', 'gather_stone', { type: 'feature', featureId: quarry?.id ?? '' })).toMatchObject({ accepted: false, code: 'precondition' });
    expect(seen.bad).toEqual([]);
    expect(seen.started.every((e) => e.durationMs === 12_000 && e.animation === 'mine')).toBe(true);
    expect(world.features().find((f) => f.id === quarry?.id)).toMatchObject({ kind: 'quarry' });
    // A rock still takes 10 s and runs out after three.
    expect(world.catalog.get('gather_stone')?.durationMs).toBe(10_000);
  });

  it('works for scripted life and the director even when the user placed it, and two can use it at once', () => {
    const world = sketchWorld(FIELD);
    world.place({ placeable: 'quarry', at: { x: 6, y: 5 }, source: 'user' });
    world.completeConstructionNow();
    const quarry = world.features().find((f) => f.kind === 'quarry');
    for (const [id, source] of [['mia', 'autonomy'], ['otto', 'director']] as const) {
      expect(world.submitIntent({ villagerId: id, actionId: 'gather_stone', target: { type: 'feature', featureId: quarry?.id ?? '' }, source })).toMatchObject({ accepted: true });
    }
    world.step(60_000);
    expect(world.villager('mia')?.inventory['stone']).toBeGreaterThan(0);
    expect(world.villager('otto')?.inventory['stone']).toBeGreaterThan(0);
  });

  it('scripted life prefers a reachable quarry over a rock when it needs stone', () => {
    const base = sketchWorld({ ...FIELD, rows: FIELD.rows.map((r, y) => (y === 2 ? '.o..................' : r)), villagers: { mia: [2, 3], otto: [19, 11] }, autonomy: true });
    base.place({ placeable: 'quarry', at: { x: 14, y: 8 }, source: 'user' });
    base.completeConstructionNow();
    const world = base;
    // A site that needs stone, so someone goes to get it.
    world.setMode('survival');
    world.place({ placeable: 'well', at: { x: 8, y: 6 }, source: 'user' });
    const seen = watch(world);
    runUntil(world, () => seen.started.some((e) => e.actionId === 'gather_stone'), 5 * MIN);
    const first = seen.started.find((e) => e.actionId === 'gather_stone');
    expect(world.map.featureAt(first?.target?.x ?? 0, first?.target?.y ?? 0)?.kind).toBe('quarry');
    expect(seen.bad).toEqual([]);
  });

  it('falls back to a rock when no quarry can be reached', () => {
    const world = sketchWorld({ rows: ['.o..............', '................', '....WWWW........', '....Wqq.........'.replace('q', '.').replace('q', '.'), '................'], villagers: { mia: [2, 2] }, autonomy: true });
    world.setMode('survival');
    world.place({ placeable: 'well', at: { x: 8, y: 0 }, source: 'user' });
    const seen = watch(world);
    runUntil(world, () => seen.started.some((e) => e.actionId === 'gather_stone'), 5 * MIN);
    expect(world.map.featureAt(seen.started.find((e) => e.actionId === 'gather_stone')?.target?.x ?? 0, 0)?.kind).toBe('rock');
  });
});
