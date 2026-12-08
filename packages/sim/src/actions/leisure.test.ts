import { describe, expect, it } from 'vitest';
import { firstFreeSeat } from './seating.js';
import { watch, type Started } from '../testing/action-oracle.js';
import { runUntil, sketchWorld, type SketchOptions } from '../testing/sketch-world.js';
import { World } from '../world.js';

const MIN = 60_000;

const LEISURE: readonly (readonly [string, string])[] = [
  ['read', 'read'],
  ['sit_bench', 'sit'],
  ['watch_water', 'idle'],
  ['draw_water', 'water'],
  ['browse_market', 'emote'],
  ['tend_animals', 'water'],
  ['admire', 'emote'],
];

/** A yard at ten in the morning (day), with room for a few villagers. */
const YARD: SketchOptions = {
  rows: Array.from({ length: 14 }, () => '.'.repeat(24)),
  villagers: { mia: [1, 1], otto: [22, 12], ada: [1, 12], bram: [22, 1] },
  clock: { startHour: 10 },
};

/** A stream along row 3 from a spring at (1,3); the rock at (0,3) shuts the way round its source. */
const STREAM: SketchOptions = {
  rows: ['................', '................', '................', 'oS..............', '................', '................', '................', '................'],
  elevation: ['9999999999999999', '9999999999999999', '9999999999999999', '9876543210000000', '9999999999999999', '9999999999999999', '9999999999999999', '9999999999999999'],
  villagers: { mia: [3, 1], otto: [3, 6] },
  clock: { startHour: 10 },
};

function put(world: World, kind: string, x: number, y: number): void {
  expect(world.applyUserEdit({ type: 'placeFeature', x, y, kind })).toEqual({ ok: true });
}

function start(world: World, villagerId: string, actionId: string, target?: Parameters<World['submitIntent']>[0]['target']): ReturnType<World['submitIntent']> {
  return world.submitIntent({ villagerId, actionId, ...(target !== undefined ? { target } : {}), source: 'user' });
}

function finish(world: World, villagerId: string): void {
  runUntil(world, () => world.villager(villagerId)?.task === null, 5 * MIN);
}

/** Starts the action, lets it run to the end and returns what the world said when it began. */
function perform(world: World, villagerId: string, actionId: string, target?: Parameters<World['submitIntent']>[0]['target']): Started {
  const seen = watch(world);
  const r = start(world, villagerId, actionId, target);
  expect(r, JSON.stringify(r)).toMatchObject({ accepted: true });
  finish(world, villagerId);
  expect(seen.bad).toEqual([]);
  const e = seen.started[0];
  if (e === undefined) throw new Error(`${actionId} never started`);
  return e;
}

describe('the leisure catalogue', () => {
  const world = sketchWorld(YARD);

  it.each(LEISURE)('%s is data with a leisure tag and the %s animation', (id, animation) => {
    const a = world.catalog.get(id);
    expect(a).toBeDefined();
    expect(a?.tags).toContain('leisure');
    expect(a?.animation).toBe(animation);
    expect(a?.notForDirector).not.toBe(true);
    expect(a?.internal).not.toBe(true);
  });

  it('is offered to the director with a landmark, feature or "nearest" as the target', () => {
    const listed = world.describeActions().actions;
    for (const [id] of LEISURE) {
      const a = listed.find((x) => x.id === id);
      expect(a, id).toBeDefined();
      expect(a?.target).toContain('none=nearest');
    }
    expect(listed.find((a) => a.id === 'read')?.target).toContain('feature:shade');
    expect(listed.find((a) => a.id === 'read')?.target).toContain('landmark');
    expect(JSON.stringify(world.describeActions().intentSchema)).toContain('"tend_animals"');
  });

  it('has the specified times, needs and conditions', () => {
    const spec = (id: string): { min: number; max: number } => ({ min: (world.catalog.get(id)?.durationMs ?? 0) / 1000, max: (world.catalog.get(id)?.durationMaxMs ?? world.catalog.get(id)?.durationMs ?? 0) / 1000 });
    expect(spec('read')).toEqual({ min: 30, max: 60 });
    expect(spec('sit_bench')).toEqual({ min: 20, max: 40 });
    expect(spec('watch_water')).toEqual({ min: 15, max: 30 });
    expect(spec('draw_water')).toEqual({ min: 8, max: 8 });
    expect(spec('browse_market')).toEqual({ min: 10, max: 20 });
    expect(spec('tend_animals')).toEqual({ min: 10, max: 10 });
    expect(spec('admire')).toEqual({ min: 10, max: 20 });
    const fx = (id: string): unknown => world.catalog.get(id)?.effects;
    expect(fx('read')).toEqual([{ op: 'needs', params: { curiosity: -30, energy: 5 } }]);
    expect(fx('sit_bench')).toEqual([{ op: 'needs', params: { energy: 15, social: 5 } }]);
    expect(fx('watch_water')).toEqual([{ op: 'needs', params: { curiosity: -15 } }]);
    expect(fx('draw_water')).toEqual([]);
    expect(fx('browse_market')).toEqual([{ op: 'needs', params: { social: 10 } }]);
    expect(fx('tend_animals')).toEqual([{ op: 'needs', params: { social: 5 } }]);
    expect(fx('admire')).toEqual([{ op: 'needs', params: { curiosity: -15 } }]);
  });
});

describe('read', () => {
  it('beside a mature tree, on open ground, back to the trunk, for 30 to 60 s; curiosity -30, energy +5', () => {
    const world = sketchWorld({ ...YARD, rows: YARD.rows.map((r, y) => (y === 6 ? '..........T.............' : r)) });
    const before = world.villager('mia')?.needs;
    const e = perform(world, 'mia', 'read');
    expect(e.durationMs).toBeGreaterThanOrEqual(30_000);
    expect(e.durationMs).toBeLessThanOrEqual(60_000);
    expect(e.durationMs % 1000).toBe(0);
    expect(e.animation).toBe('read');
    expect(e.target).toEqual({ x: 10, y: 6 });
    const after = world.villager('mia')?.needs;
    // Needs drift a little while it walks and reads; the effect is much larger than the drift.
    expect((before?.curiosity ?? 0) - (after?.curiosity ?? 0)).toBeGreaterThan(20);
    expect(world.villager('mia')?.activity).toBe('idle');
  });

  it('the length is a seeded draw: it varies, and a replay gives the same lengths', () => {
    const lengths = (seed: number): number[] => {
      const out: number[] = [];
      for (let i = 0; i < 6; i++) {
        const world = sketchWorld({ ...YARD, seed: seed * 100 + i, rows: YARD.rows.map((r, y) => (y === 6 ? '..........T.............' : r)) });
        out.push(perform(world, 'mia', 'read').durationMs);
      }
      return out;
    };
    expect(new Set(lengths(1)).size).toBeGreaterThan(2);
    expect(lengths(1)).toEqual(lengths(1));
  });

  it('is refused at night, in rain and in a storm, and with no mature tree (a young one is not enough)', () => {
    const rows = YARD.rows.map((r, y) => (y === 6 ? '..........T...t.........' : r));
    const world = sketchWorld({ ...YARD, rows });
    expect(start(world, 'mia', 'read')).toMatchObject({ accepted: true });
    for (const kind of ['rain', 'storm'] as const) {
      const w = sketchWorld({ ...YARD, rows });
      w.setWeather(kind, 5 * MIN);
      expect(start(w, 'mia', 'read'), kind).toMatchObject({ accepted: false, code: 'precondition' });
    }
    const night = sketchWorld({ ...YARD, rows, clock: { startHour: 23 } });
    expect(start(night, 'mia', 'read')).toMatchObject({ accepted: false, code: 'precondition', reason: expect.stringContaining('daytime') });
    const young = sketchWorld({ ...YARD, rows: YARD.rows.map((r, y) => (y === 6 ? '..........t.............' : r)) });
    expect(start(young, 'mia', 'read')).toMatchObject({ accepted: false });
  });

  it('a mature tree beyond 12 tiles is not "nearest"; a target names it', () => {
    const world = sketchWorld({ ...YARD, rows: YARD.rows.map((r, y) => (y === 12 ? '.......................T' : r)), villagers: { mia: [1, 1] } });
    expect(start(world, 'mia', 'read')).toMatchObject({ accepted: false });
    expect(start(world, 'mia', 'read', { type: 'tile', x: 23, y: 12 })).toMatchObject({ accepted: true });
  });
});

describe('sit_bench', () => {
  it('chooses the leftmost unoccupied seat on any seat-tagged footprint', () => {
    expect(firstFreeSeat(2, new Set())).toBe(0);
    expect(firstFreeSeat(2, new Set([0]))).toBe(1);
    expect(firstFreeSeat(2, new Set([1]))).toBe(0);
    expect(firstFreeSeat(2, new Set([0, 1]))).toBeUndefined();
    expect(firstFreeSeat(1, new Set([0]))).toBeUndefined();
  });

  it('assigns seats and approaches for another kind with the seat tag', () => {
    const world = sketchWorld(YARD);
    expect(world.registerCustomKind({ id: 'custom:pew', title: 'Pew', description: 'A wooden pew.', category: 'decoration',
      footprint: { w: 2, h: 2 }, blocksMovement: true, build: { instant: true }, tags: ['seat'] })).toEqual({ ok: true });
    put(world, 'custom:pew', 8, 6);
    expect(perform(world, 'mia', 'sit_bench')).toMatchObject({ seat: 0, facing: 's' });
    expect(world.villager('mia')).toMatchObject({ x: 8, y: 8 });
  });

  it('walks to the front even from the back, then sits facing south', () => {
    const world = sketchWorld(YARD);
    put(world, 'bench', 8, 6);
    const e = perform(world, 'mia', 'sit_bench');
    expect(e.durationMs).toBeGreaterThanOrEqual(20_000);
    expect(e.durationMs).toBeLessThanOrEqual(40_000);
    expect(e.animation).toBe('sit');
    expect(e).toMatchObject({ target: { x: 8, y: 6 }, seat: 0, facing: 's' });
    expect(world.villager('mia')).toMatchObject({ x: 8, y: 7 });
  });

  it('assigns the left and right seats in order, refusing a third until a seat is free', () => {
    const world = sketchWorld({ ...YARD, villagers: { mia: [4, 6], otto: [12, 8], ada: [9, 3] } });
    put(world, 'bench', 8, 6);
    expect(start(world, 'mia', 'sit_bench')).toMatchObject({ accepted: true });
    expect(start(world, 'otto', 'sit_bench', { type: 'tile', x: 9, y: 6 })).toMatchObject({ accepted: true });
    expect(start(world, 'ada', 'sit_bench', { type: 'tile', x: 8, y: 6 })).toMatchObject({ accepted: false, code: 'target_reserved' });
    const task = (id: string) => world.snapshot().villagers.find((villager) => villager.id === id)?.task;
    expect(task('mia')).toMatchObject({ stand: { x: 8, y: 7 }, target: { seat: 0 } });
    expect(task('otto')).toMatchObject({ stand: { x: 9, y: 7 }, target: { seat: 1 } });
    finish(world, 'mia');
    expect(start(world, 'ada', 'sit_bench', { type: 'tile', x: 8, y: 6 })).toMatchObject({ accepted: true });
  });
});

it('uses another side when the bench front is blocked', () => {
  const world = sketchWorld({ ...YARD, villagers: { mia: [8, 5] } });
  put(world, 'bench', 8, 6);
  put(world, 'rock', 8, 7);
  put(world, 'rock', 9, 7);
  expect(perform(world, 'mia', 'sit_bench')).toMatchObject({ seat: 0, facing: 's' });
  expect(world.villager('mia')).toMatchObject({ x: 8, y: 5 });
  expect(start(world, 'mia', 'go_to', { type: 'tile', x: 8, y: 6 })).toMatchObject({ accepted: true });
  finish(world, 'mia');
  expect(world.villager('mia')).toMatchObject({ x: 8, y: 5 });
});

describe('watch_water', () => {
  it('on a bank beside the water, facing it, 15 to 30 s; curiosity -15', () => {
    const world = sketchWorld(STREAM);
    const e = perform(world, 'mia', 'watch_water');
    expect(e.durationMs).toBeGreaterThanOrEqual(15_000);
    expect(e.durationMs).toBeLessThanOrEqual(30_000);
    expect(e.animation).toBe('idle');
    const at = e.target;
    expect(world.map.waterAt(at?.x ?? 0, at?.y ?? 0)).toBeGreaterThan(0);
  });

  it('may be done from a bridge, looking along the stream', () => {
    const world = sketchWorld({ ...STREAM, rows: STREAM.rows.map((r) => r) });
    world.place({ placeable: 'bridge', at: { x: 6, y: 3 }, source: 'user' });
    world.place({ placeable: 'bridge', at: { x: 7, y: 3 }, source: 'user' });
    world.completeConstructionNow();
    const seen = watch(world);
    expect(start(world, 'mia', 'go_to', { type: 'tile', x: 6, y: 3 })).toMatchObject({ accepted: true });
    finish(world, 'mia');
    // Water at 5,3 (upstream) and 8,3: from the bridge tile the water beside it is watched, or from the bank.
    expect(start(world, 'mia', 'watch_water', { type: 'tile', x: 5, y: 3 })).toMatchObject({ accepted: true });
    finish(world, 'mia');
    expect(seen.bad).toEqual([]);
    expect(seen.started.map((e) => e.actionId).filter((id) => id !== 'go_to')).toEqual(['watch_water']);
    expect(world.villager('mia')).toMatchObject({ x: 6, y: 3, facing: 'w' });
  });

  it('needs water to watch', () => {
    const world = sketchWorld(YARD);
    expect(start(world, 'mia', 'watch_water')).toMatchObject({ accepted: false });
  });
});

describe('draw_water', () => {
  it('beside a well, facing it, 8 s, and nothing is produced', () => {
    const world = sketchWorld(YARD);
    put(world, 'well', 8, 6);
    const e = perform(world, 'mia', 'draw_water');
    expect(e.durationMs).toBe(8000);
    expect(e.animation).toBe('water');
    expect(world.villager('mia')?.inventory).toEqual({});
  });

  it('no two villagers on one side of a well; a different side is fine, and when all eight are taken the next is refused', () => {
    const world = sketchWorld({ ...YARD, villagers: Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map((n, i) => [n, [i, 0] as [number, number]])) });
    put(world, 'well', 8, 6);
    const stands = new Set<string>();
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
      expect(start(world, id, 'draw_water'), id).toMatchObject({ accepted: true });
    }
    world.step(30_000);
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) stands.add(`${world.villager(id)?.x},${world.villager(id)?.y}`);
    expect(stands.size).toBe(8);
    for (const key of stands) {
      const [x, y] = key.split(',').map(Number);
      expect(Math.max(Math.abs((x ?? 0) - 8), Math.abs((y ?? 0) - 6))).toBe(1);
    }
  });

  it('with every side held, the ninth villager is turned away', () => {
    const world = sketchWorld({ ...YARD, villagers: Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map((n, i) => [n, [i, 0] as [number, number]])) });
    put(world, 'well', 8, 6);
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) start(world, id, 'draw_water');
    expect(start(world, 'i', 'draw_water')).toMatchObject({ accepted: false, code: 'target_reserved' });
  });
});

describe('browse_market', () => {
  it('on the tile directly south of the stall, facing it, 10 to 20 s; social +10', () => {
    const world = sketchWorld(YARD);
    put(world, 'market_stall', 8, 6);
    const e = perform(world, 'mia', 'browse_market');
    expect(e.durationMs).toBeGreaterThanOrEqual(10_000);
    expect(e.durationMs).toBeLessThanOrEqual(20_000);
    expect(e.animation).toBe('emote');
    expect([8, 9]).toContain(world.villager('mia')?.x);
    expect(world.villager('mia')).toMatchObject({ y: 7, facing: expect.stringMatching(/^(n|ne|nw)$/) });
  });

  it('one villager to a tile of the counter: the stall is 2 tiles wide, so a third is turned away', () => {
    const world = sketchWorld({ ...YARD, villagers: { mia: [4, 6], otto: [12, 8], ada: [9, 3] } });
    put(world, 'market_stall', 8, 6);
    expect(start(world, 'mia', 'browse_market')).toMatchObject({ accepted: true });
    expect(start(world, 'otto', 'browse_market')).toMatchObject({ accepted: true });
    expect(start(world, 'ada', 'browse_market')).toMatchObject({ accepted: false, code: 'target_reserved' });
    world.step(40_000);
    const spots = new Set(['mia', 'otto'].map((id) => `${world.villager(id)?.x},${world.villager(id)?.y}`));
    expect(spots.size).toBe(2);
  });
});

describe('tend_animals', () => {
  it('beside an idle animal, facing it, 10 s; the animal stays put meanwhile', () => {
    const world = sketchWorld({ ...YARD, villagers: { mia: [5, 5] } });
    world.place({ placeable: 'sheep', at: { x: 9, y: 6 }, source: 'user' });
    const id = world.animals()[0]?.id ?? '';
    // Wait for a moment it stands about.
    runUntil(world, () => world.animal(id)?.state === 'idle', 60_000);
    const here = { x: world.animal(id)?.x ?? 0, y: world.animal(id)?.y ?? 0 };
    const movements: number[] = [];
    world.on((ev) => {
      if (ev.type === 'animalMovementPlanned') movements.push(ev.timeMs);
    });
    const began = world.timeMs;
    const e = perform(world, 'mia', 'tend_animals');
    expect(e.durationMs).toBe(10_000);
    expect(e.animation).toBe('water');
    expect(e.target).toEqual(here);
    // The animal did not budge during the ten seconds (it may move on once let go).
    const during = world.animal(id);
    expect(during).toMatchObject({ x: here.x, y: here.y });
    // No walk was planned for it while it was being tended (it may set off once let go).
    expect(movements.filter((t) => t < began + 10_000)).toEqual([]);
  });

  it('is refused with no animal, or only a walking one; and an unknown tile has none', () => {
    const none = sketchWorld(YARD);
    expect(start(none, 'mia', 'tend_animals')).toMatchObject({ accepted: false });
    const world = sketchWorld({ ...YARD, villagers: { mia: [5, 5] } });
    world.place({ placeable: 'cow', at: { x: 9, y: 6 }, source: 'user' });
    const id = world.animals()[0]?.id ?? '';
    runUntil(world, () => world.animal(id)?.state === 'walking', 120_000);
    expect(start(world, 'mia', 'tend_animals')).toMatchObject({ accepted: false });
    expect(start(world, 'mia', 'tend_animals', { type: 'tile', x: 0, y: 0 })).toMatchObject({ accepted: false, code: 'target_missing' });
  });

  it('a held animal cannot be tended', () => {
    const world = sketchWorld({ ...YARD, villagers: { mia: [5, 5] } });
    world.place({ placeable: 'dog', at: { x: 9, y: 6 }, source: 'user' });
    world.holdAnimal(world.animals()[0]?.id ?? '');
    expect(start(world, 'mia', 'tend_animals')).toMatchObject({ accepted: false });
  });
});

describe('admire', () => {
  it.each(['statue', 'fountain'])('beside a %s, facing it, 10 to 20 s; curiosity -15', (kind) => {
    const world = sketchWorld(YARD);
    put(world, kind, 8, 6);
    const e = perform(world, 'mia', 'admire');
    expect(e.durationMs).toBeGreaterThanOrEqual(10_000);
    expect(e.durationMs).toBeLessThanOrEqual(20_000);
    expect(e.animation).toBe('emote');
  });
});

describe('scripted life and pastimes', () => {
  it('curious villagers by trees and water read and watch the water by default', () => {
    const base = sketchWorld({ ...STREAM, rows: STREAM.rows.map((r, y) => (y === 0 || y === 1 ? '........TTTTTTT.' : r)), villagers: { mia: [3, 1], otto: [4, 1], ada: [5, 1] }, autonomy: true });
    const s = base.snapshot();
    const world = World.restore(JSON.parse(JSON.stringify({ ...s, villagers: s.villagers.map((v) => ({ ...v, needs: { ...v.needs, curiosity: 95, energy: 90 } })) })));
    const seen = watch(world);
    world.step(4 * MIN);
    expect(seen.bad).toEqual([]);
    const counts = (id: string): number => seen.started.filter((e) => e.actionId === id).length;
    expect(counts('read') + counts('watch_water')).toBeGreaterThanOrEqual(3);
  });

  it('a tired villager sits on a bench within reach', () => {
    const base = sketchWorld({ ...YARD, villagers: { mia: [7, 6], otto: [9, 7] }, autonomy: true });
    put(base, 'bench', 8, 8);
    const s = base.snapshot();
    const world = World.restore(JSON.parse(JSON.stringify({ ...s, villagers: s.villagers.map((v) => ({ ...v, needs: { ...v.needs, energy: 35 } })) })));
    const seen = watch(world);
    world.step(MIN);
    expect(seen.bad).toEqual([]);
    expect(seen.started.some((e) => e.actionId === 'sit_bench')).toBe(true);
  });

  it('chooses a pastime only when a place for it can be reached within 12 tiles', () => {
    const world = sketchWorld({ rows: Array.from({ length: 6 }, () => '.'.repeat(60)), villagers: { mia: [2, 2], otto: [4, 3] }, clock: { startHour: 10 }, autonomy: true });
    put(world, 'bench', 55, 3);
    put(world, 'statue', 56, 1);
    put(world, 'market_stall', 55, 5);
    const s = world.snapshot();
    const tired = World.restore(JSON.parse(JSON.stringify({ ...s, villagers: s.villagers.map((v) => ({ ...v, needs: { energy: 20, social: 10, curiosity: 90 } })) })));
    const seen = watch(tired);
    tired.step(8 * MIN);
    const kinds = new Set(seen.started.map((e) => e.actionId));
    for (const far of ['sit_bench', 'admire', 'browse_market', 'read', 'watch_water', 'draw_water', 'tend_animals']) expect(kinds.has(far), far).toBe(false);
  });

  it('never starts one in a storm', () => {
    const world = sketchWorld({ ...STREAM, rows: STREAM.rows.map((r, y) => (y === 0 || y === 1 ? '........TTTTTTT.' : r)), villagers: { mia: [3, 1], otto: [4, 1], ada: [5, 1] }, autonomy: true });
    put(world, 'bench', 9, 1);
    const seen = watch(world);
    world.step(2 * MIN);
    world.setWeather('storm', 4 * MIN);
    const leisure = new Set(LEISURE.map(([id]) => id));
    let during = 0;
    world.on((e) => {
      if (e.type === 'actionStarted' && world.weather.kind === 'storm' && leisure.has(e.actionId)) during++;
    });
    world.step(3 * MIN);
    expect(during).toBe(0);
    expect(seen.bad).toEqual([]);
  });
});
