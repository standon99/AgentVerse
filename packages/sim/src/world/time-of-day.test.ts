import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../events.js';
import { runUntil, sketchWorld } from '../testing/sketch-world.js';
import { World } from '../world.js';

describe('holding the time of day', () => {
  it.each([
    ['dawn', 6], ['day', 13], ['dusk', 20], ['night', 1],
  ] as const)('holds %s at hour %i while simulation time and weather advance', (choice, hour) => {
    const world = sketchWorld({ rows: ['....', '....'], clock: { dayLengthMs: 24_000 } });
    world.setWeather('clear', 5000);
    expect(world.applyUserEdit({ type: 'setTimeOfDay', choice })).toEqual({ ok: true });
    world.step(49_000);
    expect(world.timeMs).toBe(49_000);
    expect(world.clock).toMatchObject({ day: 0, hour, phase: choice, heldPhase: choice });
    expect(world.weather.sinceMs).toBeGreaterThanOrEqual(5000);
  });

  it('resumes the clock from the held moment without emitting a phase change on release', () => {
    const world = sketchWorld({ rows: ['....', '....'], clock: { dayLengthMs: 24_000 } });
    const events: SimEvent[] = [];
    world.on((event) => events.push(event));
    world.applyUserEdit({ type: 'setTimeOfDay', choice: 'night' });
    expect(events).toContainEqual({ type: 'dayPhaseChanged', day: 0, timeMs: 0, phase: 'night' });
    world.step(31_000);
    events.length = 0;
    expect(world.applyUserEdit({ type: 'setTimeOfDay', choice: 'automatic' })).toEqual({ ok: true });
    expect(world.clock).toMatchObject({ hour: 1, phase: 'night', heldPhase: undefined });
    expect(events).toEqual([{ type: 'dayPhaseHoldChanged', timeMs: 31_000, held: false }]);
    world.step(4000);
    expect(world.clock).toMatchObject({ hour: 5, phase: 'dawn' });
  });

  it('lets villagers sleep at held night after the unheld clock would have reached daytime', () => {
    const world = sketchWorld({ rows: ['..h......', '.........', '.........'], villagers: { mia: [1, 0] } });
    const sleep = () => world.submitIntent({ villagerId: 'mia', actionId: 'sleep', source: 'user' });
    expect(sleep().accepted).toBe(false);
    world.applyUserEdit({ type: 'setTimeOfDay', choice: 'night' });
    world.step(world.clock.config.dayLengthMs + 15_000);
    expect(sleep().accepted).toBe(true);
    runUntil(world, () => world.villager('mia')?.task?.phase === 'performing');
    expect(world.villager('mia')?.task?.actionId).toBe('sleep');
  });

  it('keeps a fox under cover in held daylight and lets it roam at held dusk', () => {
    const rows = Array.from({ length: 17 }, (_, y) => y === 8 ? '.........T.......' : '.................');
    const world = sketchWorld({ rows, seed: 1, clock: { startHour: 18, dayLengthMs: 24_000 } });
    world.setWeather('clear', 90_000);
    world.applyUserEdit({ type: 'setTimeOfDay', choice: 'day' });
    expect(world.place({ placeable: 'fox', at: { x: 5, y: 8 }, source: 'user' }).accepted).toBe(true);
    const id = world.animals().at(-1)?.id;
    const fox = () => world.animals().find((animal) => animal.id === id);
    runUntil(world, () => {
      const animal = fox();
      return animal !== undefined && Math.max(Math.abs(animal.x - 9), Math.abs(animal.y - 8)) <= 1 && animal.state === 'idle';
    }, 25_000);
    const sheltered = fox();
    world.step(25_000);
    expect(fox()).toEqual(sheltered);
    world.applyUserEdit({ type: 'setTimeOfDay', choice: 'dusk' });
    runUntil(world, () => fox()?.state === 'walking', 25_000);
  });

  it('restores held and released clocks and continues deterministically', () => {
    let world = sketchWorld({ rows: ['....', '....'], clock: { dayLengthMs: 24_000 } });
    world.step(30_000);
    world.applyUserEdit({ type: 'setTimeOfDay', choice: 'dusk' });
    world.step(31_000);

    for (const heldPhase of ['dusk', undefined] as const) {
      const snapshot = JSON.parse(JSON.stringify(world.snapshot()));
      const restored = World.restore(snapshot);
      expect(restored.clock.heldPhase).toBe(heldPhase);
      expect(restored.snapshot()).toEqual(snapshot);
      restored.step(3100);
      world.step(3100);
      expect(restored.snapshot()).toEqual(world.snapshot());
      world = restored;
      world.applyUserEdit({ type: 'setTimeOfDay', choice: 'automatic' });
    }
  });

  it('loads an old clock with its original day position and automatic time', () => {
    const original = sketchWorld({ rows: ['....', '....'], clock: { dayLengthMs: 24_000 } });
    original.step(13_000);
    const snapshot = original.snapshot();
    const world = World.restore({ ...snapshot, clock: { timeMs: 13_000, dayLengthMs: 24_000, startHour: 7 } });
    expect(world.clock).toMatchObject({ hour: 20, phase: 'dusk', heldPhase: undefined });
    world.step(1000);
    expect(world.clock).toMatchObject({ hour: 21, phase: 'night' });
  });
});
