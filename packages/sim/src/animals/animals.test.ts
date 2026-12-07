import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../events.js';
import { sketchWorld, type SketchOptions } from '../testing/sketch-world.js';
import { World } from '../world.js';
import { MAX_ANIMALS, STOCK_SPECIES } from './species.js';

const MIN = 60_000;

const FIELD: SketchOptions = {
  rows: Array.from({ length: 14 }, () => '.'.repeat(20)),
  villagers: { mia: [1, 1], otto: [18, 12] },
};

/** A stream runs east along row 3 from a spring at (1,3); the rock at (0,3) shuts the way round its source. */
const STREAM: SketchOptions = {
  rows: ['..............', '..............', '..............', 'oS............', '..............', '..............', '..............', '..............'],
  elevation: ['99999999999999', '99999999999999', '99999999999999', '98765432100000', '99999999999999', '99999999999999', '99999999999999', '99999999999999'],
  villagers: { mia: [3, 1], otto: [3, 6] },
};

/** Records every event from now on. */
function record(world: World): SimEvent[] {
  const events: SimEvent[] = [];
  world.on((e) => events.push(e));
  return events;
}

function addAnimal(world: World, species: string, x: number, y: number): string {
  const r = world.place({ placeable: species, at: { x, y }, source: 'user' });
  if (!r.accepted) throw new Error(r.reason);
  const ids = world.animals().map((a) => a.id);
  return ids[ids.length - 1] as string;
}

/** An independent statement of the rules: where may an animal of a species stand? */
function mayStand(world: World, species: string, x: number, y: number): boolean {
  if (!world.map.inBounds(x, y)) return false;
  const f = world.map.featureAt(x, y);
  const kind = f === undefined ? undefined : world.kinds.features.get(f.kind);
  if (kind?.blocksMovement === true) return false;
  if (kind !== undefined && ['wall', 'fence', 'gate'].some((t) => kind.tags.includes(t))) return false;
  if (world.kinds.species.get(species)?.wild) {
    const ground = world.map.groundAt(x, y);
    if (world.map.waterAt(x, y) > 0 || kind?.tags.includes('building')) return false;
    if (ground === 'grass' || ground === 'meadow' || (species === 'fox' && ground === 'dirt')) return true;
    return species === 'rabbit' && ground === 'tilled_soil' && f === undefined &&
      [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].some(([nx, ny]) =>
        nx !== undefined && ny !== undefined && world.map.inBounds(nx, ny) && ['grass', 'meadow'].includes(world.map.groundAt(nx, ny)));
  }
  if (world.map.waterAt(x, y) > 0) return world.kinds.species.get(species)?.swims === true || kind?.crossesWater === true;
  return true;
}

type Changed = Extract<SimEvent, { type: 'animalStateChanged' }>;
type Planned = Extract<SimEvent, { type: 'animalMovementPlanned' }>;

describe('species are data', () => {
  it('the stock species: how far each roams, which swims', () => {
    const by = Object.fromEntries(STOCK_SPECIES.map((s) => [s.id, s]));
    expect(Object.keys(by)).toEqual(['chicken', 'sheep', 'cow', 'dog', 'cat', 'duck', 'rabbit', 'fox']);
    expect(STOCK_SPECIES.map((s) => s.roam)).toEqual([3, 5, 5, 10, 8, 6, 2, 5]);
    expect(STOCK_SPECIES.filter((s) => s.swims).map((s) => s.id)).toEqual(['duck']);
    for (const s of STOCK_SPECIES) {
      expect(s.title.length).toBeGreaterThan(0);
      expect(s.tilesPerSecond).toBeGreaterThan(0);
    }
    expect(by['dog']?.tilesPerSecond).toBeGreaterThan(by['cow']?.tilesPerSecond ?? 99);
  });

  it('each species is an instant, free placeable in the animals category, for near and at', () => {
    const world = sketchWorld(FIELD);
    for (const s of STOCK_SPECIES) {
      expect(world.placeables.get(s.id)).toMatchObject({ category: 'animals', instant: true, cost: {}, workMs: 0, forms: ['near', 'at'], becomes: { animal: s.id }, custom: false });
    }
    const listed = world.describePlaceables();
    expect(listed.placeables.filter((p) => p.category === 'animals').map((p) => p.id)).toEqual(['chicken', 'sheep', 'cow', 'dog', 'cat', 'duck', 'rabbit', 'fox']);
    expect(JSON.stringify(listed.placementSchema)).toContain('"duck"');
    // Another theme's species is one more registry entry, and one more placeable.
    const kinds = sketchWorld(FIELD).kinds;
    kinds.species.register({ id: 'goat', title: 'Goat', tilesPerSecond: 1.1, roam: 4, swims: false });
    expect(sketchWorld({ ...FIELD, kinds }).placeables.get('goat')).toMatchObject({ category: 'animals' });
  });
});

describe('adding animals goes through placing', () => {
  it('"at" puts one on a tile at once; "near" a villager on the nearest tile it can stand on; events say so', () => {
    const world = sketchWorld(FIELD);
    const events = record(world);
    const r = world.place({ placeable: 'chicken', at: { x: 5, y: 5 }, source: 'user' });
    expect(r).toMatchObject({ accepted: true, placeable: 'chicken', siteIds: [], cost: {}, tiles: [{ x: 5, y: 5 }], summary: 'a chicken at 5,5; appears at once' });
    expect(world.sites()).toEqual([]);
    expect(world.animals()).toMatchObject([{ id: 'a1', species: 'chicken', x: 5, y: 5, home: { x: 5, y: 5 }, state: 'idle', animation: 'idle', held: false }]);
    expect(events).toContainEqual({ type: 'animalAdded', timeMs: 0, animalId: 'a1', species: 'chicken', at: { x: 5, y: 5 }, home: { x: 5, y: 5 } });
    expect(events).toContainEqual(expect.objectContaining({ type: 'placementAccepted', placeable: 'chicken', siteIds: [] }));
    const near = world.place({ placeable: 'cow', near: 'mia', source: 'director' });
    expect(near).toMatchObject({ accepted: true });
    expect(world.animals()[1]).toMatchObject({ species: 'cow', x: 1, y: 1 });
    expect(world.recentEvents().join(' ')).toContain('Director placed cow at 1,1');
  });

  it('refuses a tile the species cannot stand on, readably: a wall, a tree, water, off the map', () => {
    const world = sketchWorld({ ...STREAM, rows: STREAM.rows.map((r, y) => (y === 5 ? 'WWWW.T........' : r)) });
    expect(world.place({ placeable: 'sheep', at: { x: 1, y: 5 }, source: 'user' })).toMatchObject({ accepted: false, code: 'no_room', reason: 'A sheep cannot stand at 1,5: a wall is in the way at 1,5.' });
    expect(world.place({ placeable: 'sheep', at: { x: 5, y: 5 }, source: 'user' })).toMatchObject({ accepted: false, reason: expect.stringContaining('tree') });
    expect(world.place({ placeable: 'sheep', at: { x: 6, y: 3 }, source: 'user' })).toMatchObject({ accepted: false, reason: 'A sheep cannot stand at 6,3: 6,3 is under water.' });
    expect(world.place({ placeable: 'sheep', at: { x: 40, y: 3 }, source: 'user' })).toMatchObject({ accepted: false, reason: expect.stringContaining('off the map') });
    expect(world.previewPlacement({ placeable: 'sheep', at: { x: 6, y: 3 }, source: 'user' })).toMatchObject({ ok: false });
    expect(world.animals()).toEqual([]);
    // A duck may swim; a gate stops a hen though not a person.
    expect(world.place({ placeable: 'duck', at: { x: 6, y: 3 }, source: 'user' })).toMatchObject({ accepted: true });
    world.applyUserEdit({ type: 'placeFeature', x: 4, y: 6, kind: 'gate' });
    expect(world.place({ placeable: 'chicken', at: { x: 4, y: 6 }, source: 'user' })).toMatchObject({ accepted: false, reason: expect.stringContaining('gate') });
  });

  it('a duck "near" water sits on the water; any other animal on dry land', () => {
    const world = sketchWorld(STREAM);
    expect(world.place({ placeable: 'duck', near: 'mia', source: 'user' })).toMatchObject({ accepted: true, tiles: [{ x: 3, y: 3 }] });
    expect(world.place({ placeable: 'sheep', near: 'mia', source: 'user' })).toMatchObject({ accepted: true, tiles: [{ x: 3, y: 1 }] });
  });

  it('refuses the 41st animal with a reason, for preview and place alike, until one is removed', () => {
    const world = sketchWorld(FIELD);
    for (let i = 0; i < MAX_ANIMALS; i++) expect(world.place({ placeable: 'chicken', at: { x: i % 20, y: 4 + Math.floor(i / 20) }, source: 'user' })).toMatchObject({ accepted: true });
    expect(world.animals()).toHaveLength(40);
    const over = { placeable: 'sheep', at: { x: 3, y: 9 }, source: 'user' } as const;
    const reason = 'The village already has 40 animals, the most it can hold; remove one before adding another sheep.';
    expect(world.place(over)).toEqual({ accepted: false, code: 'too_many', reason });
    expect(world.previewPlacement(over)).toEqual({ ok: false, code: 'too_many', reason });
    expect(world.place({ placeable: 'cat', near: 'mia', source: 'director' })).toMatchObject({ accepted: false, code: 'too_many' });
    expect(world.removeAnimal('a7')).toBe(true);
    expect(world.removeAnimal('a7')).toBe(false);
    expect(world.place(over)).toMatchObject({ accepted: true });
    expect(world.animals()).toHaveLength(40);
  });

  it('removing is a user edit on the id, or removeAnimal; both announce it', () => {
    const world = sketchWorld(FIELD);
    const events = record(world);
    const a = addAnimal(world, 'dog', 4, 4);
    const b = addAnimal(world, 'cat', 6, 6);
    expect(world.applyUserEdit({ type: 'removeAnimal', id: a })).toEqual({ ok: true });
    expect(world.removeAnimal(b)).toBe(true);
    const gone = events.flatMap((e) => (e.type === 'animalRemoved' ? [e.animalId] : []));
    expect(gone).toEqual([a, b]);
    expect(world.animals()).toEqual([]);
  });
});

describe('what an idle animal does', () => {
  it('every 4 to 12 seconds it grazes a few seconds or strolls to a tile near home', () => {
    // From six in the morning, so the seven minutes watched are all daylight.
    const world = sketchWorld({ ...FIELD, clock: { startHour: 6 } });
    const id = addAnimal(world, 'sheep', 10, 7);
    const events = record(world);
    world.step(7 * MIN);
    const mine = events.filter((e) => 'animalId' in e && e.animalId === id);
    const changes = mine.filter((e): e is Changed => e.type === 'animalStateChanged');
    // Idle periods last 4 to 12 s (plus up to one 250 ms tick); a graze lasts 2 to 5 s.
    let idleSince = 0;
    let grazeSince = -1;
    let grazed = 0;
    let walked = 0;
    for (const c of changes) {
      if (grazeSince >= 0) {
        expect(c.state).toBe('idle');
        expect(c.timeMs - grazeSince).toBeGreaterThanOrEqual(2000);
        expect(c.timeMs - grazeSince).toBeLessThanOrEqual(5250);
        grazeSince = -1;
      }
      if (c.state === 'idle') {
        idleSince = c.timeMs;
        continue;
      }
      expect(c.timeMs - idleSince).toBeGreaterThanOrEqual(4000);
      expect(c.timeMs - idleSince).toBeLessThanOrEqual(12_250);
      if (c.state === 'grazing') {
        grazed++;
        grazeSince = c.timeMs;
        expect(c.animation).toBe('graze');
      } else {
        walked++;
        expect(c.animation).toBe('walk');
      }
    }
    expect(grazed).toBeGreaterThan(5);
    expect(walked).toBeGreaterThan(5);
    // No step of any stroll leaves the five-tile square round home.
    const plans = mine.filter((e): e is Planned => e.type === 'animalMovementPlanned');
    expect(plans.length).toBe(walked);
    for (const p of plans) {
      expect(p.steps.length).toBeGreaterThan(0);
      for (const s of p.steps) expect(Math.max(Math.abs(s.x - 10), Math.abs(s.y - 7))).toBeLessThanOrEqual(5);
    }
  });

  it('plans its walk with the same timed steps a villager does, at the species speed', () => {
    const world = sketchWorld(FIELD);
    addAnimal(world, 'dog', 10, 7);
    addAnimal(world, 'cow', 3, 11);
    const events = record(world);
    world.step(3 * MIN);
    const stepMs = (species: string): number => {
      const plan = events.find((e): e is Planned => e.type === 'animalMovementPlanned' && world.animal(e.animalId)?.species === species);
      if (plan === undefined) throw new Error(`no ${species} walk`);
      return (plan.steps[0]?.atMs ?? 0) - plan.timeMs;
    };
    expect(stepMs('dog')).toBeLessThan(stepMs('cow'));
    expect(stepMs('cow')).toBeGreaterThan(900);
    // A villager's own events are a different type: the app can tell them apart.
    expect(events.some((e) => e.type === 'movementPlanned' || e.type === 'movementStopped')).toBe(false);
  });

  it('moves between tiles: the view shows the tile it is heading for', () => {
    const world = sketchWorld(FIELD);
    const id = addAnimal(world, 'cat', 10, 7);
    let sawNext = false;
    for (let t = 0; t < 2 * MIN && !sawNext; t += 250) {
      world.step(250);
      const v = world.animal(id);
      if (v?.state === 'walking' && v.next !== null) {
        sawNext = true;
        expect(v.next.progress).toBeGreaterThanOrEqual(0);
        expect(v.next.progress).toBeLessThanOrEqual(1);
      }
    }
    expect(sawNext).toBe(true);
  });

  it('a duck likes the water: far more of its time is spent on it than chance would give', () => {
    const world = sketchWorld(STREAM);
    const id = addAnimal(world, 'duck', 6, 3);
    let wet = 0;
    let samples = 0;
    for (let t = 0; t < 20 * MIN; t += 1000) {
      world.step(1000);
      const v = world.animal(id);
      if (v === undefined) continue;
      samples++;
      if (world.map.waterAt(v.x, v.y) > 0) wet++;
    }
    // Only one tile in thirteen of the square it may roam is water.
    expect(wet / samples).toBeGreaterThan(0.3);
  });
});

describe('storms and nights', () => {
  it('in a storm every animal goes to its home tile and stays idle there', () => {
    const world = sketchWorld(FIELD);
    for (const [s, x, y] of [['sheep', 8, 6], ['chicken', 12, 8], ['dog', 4, 9]] as const) addAnimal(world, s, x, y);
    world.step(2 * MIN);
    expect(world.animals().some((a) => a.x !== a.home.x || a.y !== a.home.y)).toBe(true);
    world.setWeather('storm', 6 * MIN);
    world.step(MIN);
    for (const a of world.animals()) expect({ x: a.x, y: a.y, state: a.state }).toEqual({ x: a.home.x, y: a.home.y, state: 'idle' });
    const events = record(world);
    world.step(3 * MIN);
    expect(events.filter((e) => e.type === 'animalMovementPlanned' || e.type === 'animalStateChanged')).toEqual([]);
    // When the sky clears they wander again.
    world.setWeather('clear', 10 * MIN);
    world.step(2 * MIN);
    expect(events.some((e) => e.type === 'animalMovementPlanned')).toBe(true);
  });

  it('at night they stay idle at home, and wander again by day', () => {
    // Hour 18 at the start; night is 21:00 to 05:00; one in-world hour is 30 s.
    const world = sketchWorld({ ...FIELD, clock: { dayLengthMs: 12 * MIN, startHour: 18 } });
    addAnimal(world, 'sheep', 8, 6);
    addAnimal(world, 'cat', 12, 8);
    world.step(90_000);
    expect(world.clock.isNight).toBe(true);
    world.step(MIN);
    for (const a of world.animals()) expect({ x: a.x, y: a.y, state: a.state }).toEqual({ x: a.home.x, y: a.home.y, state: 'idle' });
    const events = record(world);
    world.step(2 * MIN);
    expect(world.clock.isNight).toBe(true);
    expect(events.filter((e) => e.type === 'animalMovementPlanned' || e.type === 'animalStateChanged')).toEqual([]);
    world.step(5 * MIN);
    expect(world.clock.phase).toBe('day');
    expect(events.some((e) => e.type === 'animalMovementPlanned')).toBe(true);
  });
});

describe("animals and villagers do not get in each other's way", () => {
  it('an animal in a one-tile corridor does not stop a villager, and a villager can be put down on an animal', () => {
    const world = sketchWorld({ rows: ['WWWWWWWW', '........', 'WWWWWWWW'], villagers: { mia: [0, 1] } });
    addAnimal(world, 'chicken', 4, 1);
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'tile', x: 7, y: 1 }, source: 'user' })).toMatchObject({ accepted: true });
    world.step(10_000);
    expect(world.villager('mia')).toMatchObject({ x: 7, y: 1 });
    world.holdVillager('mia');
    const there = world.animals()[0];
    expect(world.placeVillager('mia', there?.x ?? 0, there?.y ?? 0)).toMatchObject({ ok: true });
    world.step(60_000);
    expect(world.animals()).toHaveLength(1);
  });

  it('water stops a sheep but a bridge lets it cross; without one it never gets over', () => {
    const crossed = (bridge: boolean): boolean => {
      const world = sketchWorld(STREAM);
      if (bridge) {
        world.place({ placeable: 'bridge', at: { x: 5, y: 3 }, source: 'user' });
        world.completeConstructionNow();
      }
      const id = addAnimal(world, 'sheep', 5, 2);
      let over = false;
      for (let t = 0; t < 30 * MIN; t += 500) {
        world.step(500);
        if ((world.animal(id)?.y ?? 0) > 3) over = true;
      }
      return over;
    };
    expect(crossed(false)).toBe(false);
    expect(crossed(true)).toBe(true);
  });
});

describe('a pen keeps animals in while villagers come and go', () => {
  it('fence and gate hold sheep, hens and a cow for half an hour; villagers walk through the gate', () => {
    const world = sketchWorld({ rows: Array.from({ length: 14 }, () => '.'.repeat(24)), villagers: { mia: [2, 2], otto: [21, 11] } });
    // The pen's interior is x 8..13, y 4..8; the fence rings it, with a gate where the placer puts one.
    const rect = { x0: 8, y0: 4, x1: 13, y1: 8 };
    expect(world.place({ placeable: 'fence', around: rect, source: 'user' })).toMatchObject({ accepted: true });
    world.completeConstructionNow();
    const gate = world.features().find((f) => f.kind === 'gate');
    expect(gate).toBeDefined();
    addAnimal(world, 'sheep', 9, 5);
    addAnimal(world, 'sheep', 12, 7);
    addAnimal(world, 'chicken', 10, 6);
    addAnimal(world, 'cow', 11, 5);
    addAnimal(world, 'chicken', 12, 4);
    const inside = (x: number, y: number): boolean => x >= rect.x0 && x <= rect.x1 && y >= rect.y0 && y <= rect.y1;
    let villagerInPen = 0;
    let villagerOnGate = 0;
    let escaped = 0;
    let walking = 0;
    const seen = new Set<string>();
    for (let t = 0; t < 30 * MIN; t += 250) {
      world.step(250);
      if (t % 20_000 === 0) {
        // Mia goes into the pen and back out, again and again.
        const goIn = Math.floor(t / 20_000) % 2 === 0;
        world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: goIn ? { type: 'tile', x: 10, y: 6 } : { type: 'tile', x: 3, y: 2 }, source: 'user' });
      }
      const mia = world.villager('mia');
      if (inside(mia?.x ?? 0, mia?.y ?? 0)) villagerInPen++;
      if (gate !== undefined && mia?.x === gate.x && mia.y === gate.y) villagerOnGate++;
      for (const a of world.animals()) {
        if (world.kinds.species.get(a.species)?.wild) continue;
        if (!inside(a.x, a.y)) escaped++;
        seen.add(`${a.id}:${a.x},${a.y}`);
        if (a.state === 'walking') walking++;
      }
    }
    expect(escaped).toBe(0);
    expect(villagerInPen).toBeGreaterThan(50);
    expect(villagerOnGate).toBeGreaterThan(0);
    // They did roam about inside, a lot.
    expect(walking).toBeGreaterThan(500);
    expect(seen.size).toBeGreaterThan(40);
  });
});

describe('when the ground changes under an animal', () => {
  it('building on its tile moves it to the nearest tile it can stand on', () => {
    const world = sketchWorld(FIELD);
    const id = addAnimal(world, 'sheep', 10, 7);
    const events = record(world);
    expect(world.applyUserEdit({ type: 'placeFeature', x: 9, y: 6, kind: 'hut' })).toEqual({ ok: true });
    const v = world.animal(id);
    expect(mayStand(world, 'sheep', v?.x ?? -1, v?.y ?? -1)).toBe(true);
    expect({ x: v?.x, y: v?.y }).not.toEqual({ x: 10, y: 7 });
    expect(Math.max(Math.abs((v?.x ?? 0) - 10), Math.abs((v?.y ?? 0) - 7))).toBe(1);
    expect(events).toContainEqual({ type: 'animalDisplaced', timeMs: 0, animalId: id, from: { x: 10, y: 7 }, to: { x: v?.x, y: v?.y }, reason: 'something now stands there' });
  });

  it('rising water moves a land animal out of it (and not a duck)', () => {
    const world = sketchWorld({ rows: Array.from({ length: 9 }, () => '.'.repeat(11)), elevation: Array.from({ length: 9 }, () => '9'.repeat(11)), villagers: { mia: [1, 1] } });
    // A spring on flat ground sends a stream to the nearest edge; find a tile on it.
    const flood = world.previewWater([{ x: 5, y: 4, kind: 'spring' }]);
    let wet = -1;
    for (let i = 0; i < flood.depth.length; i++) if ((flood.depth[i] ?? 0) > 0 && i !== 4 * 11 + 5) wet = i;
    expect(wet).toBeGreaterThanOrEqual(0);
    const at = { x: wet % 11, y: Math.floor(wet / 11) };
    const sheep = addAnimal(world, 'sheep', at.x, at.y);
    const duck = addAnimal(world, 'duck', at.x, at.y);
    const events = record(world);
    expect(world.applyUserEdit({ type: 'placeFeature', x: 5, y: 4, kind: 'spring' })).toEqual({ ok: true });
    expect(world.map.waterAt(at.x, at.y)).toBeGreaterThan(0);
    const s = world.animal(sheep);
    expect(world.map.waterAt(s?.x ?? 0, s?.y ?? 0)).toBe(0);
    expect(events).toContainEqual(expect.objectContaining({ type: 'animalDisplaced', animalId: sheep, from: at, reason: 'the water rose' }));
    expect(world.animal(duck)).toMatchObject({ x: at.x, y: at.y });
    expect(events.filter((e) => e.type === 'animalDisplaced')).toHaveLength(1);
  });

  it('an animal whose home is built over takes the nearest free tile as its new home', () => {
    const world = sketchWorld(FIELD);
    const id = addAnimal(world, 'chicken', 6, 6);
    world.applyUserEdit({ type: 'placeFeature', x: 5, y: 5, kind: 'hut' });
    const v = world.animal(id);
    expect(v?.home).toEqual({ x: v?.x, y: v?.y });
    expect(mayStand(world, 'chicken', v?.home.x ?? -1, v?.home.y ?? -1)).toBe(true);
  });
});

describe("the user's hand", () => {
  it('holding stops an animal where it is and keeps it still; placing needs a held animal and a tile it may stand on', () => {
    const world = sketchWorld({ ...FIELD, rows: FIELD.rows.map((r, y) => (y === 5 ? '....WW..............' : r)) });
    const id = addAnimal(world, 'sheep', 10, 7);
    world.step(30_000);
    const events = record(world);
    expect(world.placeAnimal(id, 3, 3)).toMatchObject({ ok: false, reason: expect.stringContaining('picked up') });
    expect(world.holdAnimal('a99')).toMatchObject({ ok: false });
    expect(world.holdAnimal(id)).toEqual({ ok: true });
    const held = world.animal(id);
    expect(held).toMatchObject({ held: true, state: 'idle', next: null });
    world.step(MIN);
    expect(world.animal(id)).toMatchObject({ x: held?.x, y: held?.y });
    expect(world.placeAnimal(id, 4, 5)).toMatchObject({ ok: false, reason: expect.stringContaining('wall') });
    expect(world.placeAnimal(id, 99, 5)).toMatchObject({ ok: false, reason: expect.stringContaining('off the map') });
    expect(world.placeAnimal(id, 6, 2)).toEqual({ ok: true, at: { x: 6, y: 2 } });
    // Its home goes with it.
    expect(world.animal(id)).toMatchObject({ x: 6, y: 2, home: { x: 6, y: 2 }, held: true });
    expect(world.releaseAnimal(id)).toEqual({ ok: true });
    expect(world.animal(id)?.held).toBe(false);
    world.step(5 * MIN);
    const v = world.animal(id);
    expect(Math.max(Math.abs((v?.x ?? 0) - 6), Math.abs((v?.y ?? 0) - 2))).toBeLessThanOrEqual(5);
    expect(events.filter((e) => e.type === 'animalHeld' || e.type === 'animalPlaced').map((e) => e.type)).toEqual(['animalHeld', 'animalPlaced', 'animalHeld']);
  });

  it('only a swimmer may be put down on water', () => {
    const world = sketchWorld(STREAM);
    const sheep = addAnimal(world, 'sheep', 5, 5);
    const duck = addAnimal(world, 'duck', 5, 5);
    world.holdAnimal(sheep);
    world.holdAnimal(duck);
    expect(world.placeAnimal(sheep, 6, 3)).toMatchObject({ ok: false, reason: expect.stringContaining('under water') });
    expect(world.placeAnimal(duck, 6, 3)).toEqual({ ok: true, at: { x: 6, y: 3 } });
  });

  it('a held animal is not saved: a restored world has nobody held, but keeps where it was put', () => {
    const world = sketchWorld(FIELD);
    const id = addAnimal(world, 'cow', 10, 7);
    world.holdAnimal(id);
    world.placeAnimal(id, 12, 9);
    const back = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
    expect(back.animal(id)).toMatchObject({ x: 12, y: 9, home: { x: 12, y: 9 }, held: false });
  });
});

describe('saving, digest, determinism', () => {
  it('animals are in the snapshot and come back exactly; the sky and the rng carry on the same', () => {
    const run = (restoreMidway: boolean): string => {
      let world = sketchWorld({ ...FIELD, seed: 9 });
      addAnimal(world, 'sheep', 8, 6);
      addAnimal(world, 'duck', 12, 8);
      addAnimal(world, 'dog', 4, 9);
      world.step(2 * MIN + 137);
      if (restoreMidway) world = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
      world.step(3 * MIN);
      return JSON.stringify(world.snapshot());
    };
    expect(run(true)).toBe(run(false));
    expect(run(false)).toBe(run(false));
    expect(sketchWorld(FIELD).snapshot().animals).toEqual([]);
  });

  it('the digest gains one line with counts per species, only when there are any', () => {
    const world = sketchWorld(FIELD);
    expect(world.digest()).not.toContain('Animals');
    addAnimal(world, 'sheep', 3, 3);
    addAnimal(world, 'chicken', 5, 5);
    addAnimal(world, 'sheep', 7, 7);
    expect(world.digest().split('\n').filter((l) => l.startsWith('Animals'))).toEqual(['Animals: sheep 2, chicken 1.']);
  });

  it('an animal of a species this build lacks is dropped on restore, with a warning', () => {
    const world = sketchWorld(FIELD);
    addAnimal(world, 'sheep', 3, 3);
    const raw = JSON.parse(JSON.stringify(world.snapshot())) as { animals: { species: string }[] };
    raw.animals[0] = { ...(raw.animals[0] as { species: string }), species: 'unicorn' };
    const back = World.restore(raw);
    expect(back.animals()).toEqual([]);
    expect(back.restoreReport().join(' ')).toContain('unicorn');
  });

  it('world generation adds none', () => {
    expect(World.generate({ seed: 4, villagerCount: 5 }).animals()).toEqual([]);
  });
});

describe('no animal is ever where it may not stand', () => {
  // Generated worlds with streams, ponds, forests and rocks; animals of every species; and things
  // built, fenced and flooded around them while they wander, in storms and at night.
  it.each([1, 2, 3, 5, 8, 13])('seed %i', (seed) => {
    const world = World.generate({ mode: 'creative', seed, villagerCount: 6, clock: { startHour: 14 } });
    const anchor = world.villagers()[0]?.id ?? '';
    const stream = world.landmarks().find((l) => l.kind === 'stream' || l.kind === 'pond' || l.kind === 'lake')?.id ?? anchor;
    for (const s of STOCK_SPECIES) {
      for (const near of [anchor, stream]) world.place({ placeable: s.id, near, source: 'user' });
    }
    expect(world.animals().length).toBeGreaterThanOrEqual(6);
    const displaced = new Set<string>();
    const homes = new Map<string, string>();
    world.on((e) => {
      if (e.type === 'animalDisplaced') displaced.add(e.animalId);
    });
    const check = (): void => {
      for (const a of world.animals()) {
        expect(mayStand(world, a.species, a.x, a.y), `${a.species} ${a.id} at ${a.x},${a.y} at ${world.timeMs} ms`).toBe(true);
        const roam = world.kinds.species.get(a.species)?.roam ?? 0;
        // A home built over moves to the nearest free tile; roaming is measured from the old one till then.
        const home = `${a.home.x},${a.home.y}`;
        if (homes.get(a.id) !== undefined && homes.get(a.id) !== home) displaced.add(a.id);
        homes.set(a.id, home);
        if (!world.kinds.species.get(a.species)?.wild && !displaced.has(a.id)) expect(Math.max(Math.abs(a.x - a.home.x), Math.abs(a.y - a.home.y)), `${a.species} ${a.id} at ${a.x},${a.y} home ${home}`).toBeLessThanOrEqual(roam);
      }
    };
    for (let t = 0; t < 15 * MIN; t += 250) {
      world.step(250);
      check();
      if (t === 2 * MIN) world.place({ placeable: 'fence', around: world.landmarks().find((l) => l.kind === 'clearing')?.id ?? anchor, source: 'director' });
      if (t === 4 * MIN) world.place({ placeable: 'hut', near: anchor, source: 'director' });
      if (t === 6 * MIN) world.setWeather('storm', 2 * MIN);
      if (t === 9 * MIN) world.place({ placeable: 'tavern', near: stream, source: 'user' });
      if (t === 11 * MIN) {
        const v = world.villagers()[1];
        world.applyUserEdit({ type: 'placeFeature', x: v?.x ?? 0, y: (v?.y ?? 0) + 1, kind: 'wall' });
      }
    }
    expect(world.animals().length).toBeGreaterThanOrEqual(6);
  });
});
