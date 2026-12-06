import { describe, expect, it } from 'vitest';
import { WILD_MEADOW } from '../generation/theme.js';
import { runUntil, sketchWorld } from '../testing/sketch-world.js';
import { World } from '../world.js';
import { DEFAULT_FEATURE_KINDS } from './kinds.js';

const MIN = 60_000;

function quarry(world: World, villagerId: string): void {
  for (let i = 0; i < 3; i++) {
    expect(world.submitIntent({ villagerId, actionId: 'gather_stone', source: 'user' })).toMatchObject({ accepted: true });
    runUntil(world, () => world.villager(villagerId)?.task === null);
  }
}

const rocks = (world: World): number => world.features().filter((f) => f.kind === 'rock').length;
const pebbles = (world: World): number => world.features().filter((f) => f.kind === 'pebbles').length;

describe('stone that does not run out', () => {
  it('pebbles are growth data: forty simulated minutes into a rock, by default', () => {
    const pebblesKind = DEFAULT_FEATURE_KINDS.find((k) => k.id === 'pebbles');
    expect(pebblesKind?.transition).toMatchObject({ afterMs: 40 * MIN, growth: true, into: [{ kind: 'rock', weight: 1 }] });
    expect(WILD_MEADOW.rocks.regrowAfterMs).toBe(40 * MIN);
  });

  it('a rock gathered out leaves pebbles, and the pebbles become a rock again after the delay', () => {
    const world = sketchWorld({ rows: ['....o...', '........'], villagers: { mia: [3, 1] } });
    quarry(world, 'mia');
    expect(world.villager('mia')?.inventory['stone']).toBe(3);
    expect(rocks(world)).toBe(0);
    expect(pebbles(world)).toBe(1);
    const formedAt = world.features().find((f) => f.kind === 'pebbles')?.changeAtMs ?? 0;
    expect(formedAt - world.timeMs).toBe(40 * MIN);
    world.step(formedAt - world.timeMs - 5000);
    expect(pebbles(world)).toBe(1);
    world.step(10_000);
    expect(rocks(world)).toBe(1);
    expect(pebbles(world)).toBe(0);
    // A fresh rock holds three loads again.
    expect(world.features().find((f) => f.kind === 'rock')?.usesLeft).toBe(3);
  });

  it('the theme sets the delay', () => {
    const theme = { ...WILD_MEADOW, rocks: { ...WILD_MEADOW.rocks, regrowAfterMs: 5 * MIN } };
    const quick = sketchWorld({ rows: ['....o...', '........'], villagers: { mia: [3, 1] }, theme });
    quarry(quick, 'mia');
    quick.step(4 * MIN);
    expect(rocks(quick)).toBe(0);
    quick.step(2 * MIN);
    expect(rocks(quick)).toBe(1);
  });

  it("the user's own pebbles grow back too (growth is not decay), even inside a protected zone", () => {
    const world = sketchWorld({ rows: ['o.......', '........'], villagers: { mia: [3, 1] } });
    world.applyUserEdit({ type: 'removeFeature', x: 0, y: 0 });
    world.applyUserEdit({ type: 'placeFeature', x: 5, y: 1, kind: 'pebbles' });
    world.applyUserEdit({ type: 'protectZone', id: 'z', label: 'yard', rect: { x0: 4, y0: 0, x1: 7, y1: 1 } });
    // One rock existed at the start, so one may exist again.
    world.step(41 * MIN);
    expect(world.map.featureAt(5, 1)?.kind).toBe('rock');
  });

  it('never brings the number of rocks above what the world began with', () => {
    const world = sketchWorld({ rows: ['..o.o...', '........'], villagers: { mia: [3, 1] } });
    expect(rocks(world)).toBe(2);
    quarry(world, 'mia');
    expect(rocks(world)).toBe(1);
    expect(pebbles(world)).toBe(1);
    // The user adds a rock of their own: two again, so the pebbles must stay pebbles however long.
    world.applyUserEdit({ type: 'placeFeature', x: 7, y: 0, kind: 'rock' });
    world.step(130 * MIN);
    expect(rocks(world)).toBe(2);
    expect(pebbles(world)).toBe(1);
    // Take that rock away and there is room: the pebbles settle at the next try.
    world.applyUserEdit({ type: 'removeFeature', x: 7, y: 0 });
    world.step(90 * MIN);
    expect(rocks(world)).toBe(2);
    expect(pebbles(world)).toBe(0);
  });

  // Two seconds alone, but far longer when every test file runs at once on a busy machine.
  it('in a generated world the rock count never passes the generated count, however much is quarried', { timeout: 30_000 }, () => {
    const world = World.generate({ seed: 'quarry', villagerCount: 10 });
    const start = rocks(world);
    expect(start).toBeGreaterThan(3);
    const anchor = world.villagers()[0]?.id ?? '';
    // Keep a big stone order open so villagers quarry steadily.
    for (let i = 0; i < 3; i++) world.place({ placeable: 'stone_keep', near: anchor, source: 'user' });
    let worst = 0;
    let sawPebbles = false;
    for (let t = 0; t < 120 * MIN; t += 5000) {
      world.step(5000);
      worst = Math.max(worst, rocks(world));
      sawPebbles ||= pebbles(world) > 0;
    }
    expect(worst).toBeLessThanOrEqual(start);
    expect(sawPebbles).toBe(true);
  });

  it('survives a snapshot: the cap is saved with the world', () => {
    const world = sketchWorld({ rows: ['..o.o...', '........'], villagers: { mia: [3, 1] } });
    quarry(world, 'mia');
    const restored = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
    expect(restored.snapshot().rockTarget).toBe(2);
    restored.applyUserEdit({ type: 'placeFeature', x: 7, y: 0, kind: 'rock' });
    restored.step(130 * MIN);
    expect(rocks(restored)).toBe(2);
  });
});
