import { expect, it } from 'vitest';
import { World } from '@agentverse/sim';
import { buildWorldView } from '../../core/world/world-translation.js';
import { campfireLit, fireFrame, fireGlow } from './fire-display.js';
import { PERFORMANCE_LEVELS } from './performance.js';

it('lights campfires by phase and use, unless wet weather puts them out', () => {
  expect(campfireLit('clear', 'day', false)).toBe(false);
  expect(campfireLit('clear', 'day', true)).toBe(true);
  expect(campfireLit('cloudy', 'dusk', false)).toBe(true);
  expect(campfireLit('fog', 'night', false)).toBe(true);
  expect(campfireLit('clear', 'dawn', false)).toBe(false);
  expect(campfireLit('rain', 'night', true)).toBe(false);
  expect(campfireLit('storm', 'dusk', true)).toBe(false);
  expect(campfireLit('clear', 'night', false)).toBe(true);
});

it('restores a permanent fire lit at night, then puts it out in rain and relights it in clear weather', () => {
  const world = World.generate({ seed: 3, mode: 'creative', clock: { startHour: 1 }, autonomy: { enabled: false } });
  const placement = world.place({ near: world.villagers()[0]!.id, placeable: 'campfire', source: 'director' });
  expect(placement.accepted).toBe(true);
  world.completeConstructionNow();
  world.setWeather('clear');
  const loaded = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
  const centre = { x: 0, y: 0 };
  const first = buildWorldView(world, centre);
  const restored = buildWorldView(loaded, centre);
  expect(restored.features.find(({ kind }) => kind === 'campfire')).toEqual(first.features.find(({ kind }) => kind === 'campfire'));
  expect(restored.features.some(({ kind }) => kind === 'campfire')).toBe(true);
  expect(campfireLit(restored.weather, restored.dayPhase, false)).toBe(true);
  loaded.setWeather('rain');
  expect(campfireLit(buildWorldView(loaded, centre).weather, restored.dayPhase, false)).toBe(false);
  loaded.setWeather('clear');
  expect(campfireLit(buildWorldView(loaded, centre).weather, restored.dayPhase, false)).toBe(true);
});

it.each([105, 120])('plays every campfire or forge frame at the correct speed (%i ms)', (frameMs) => {
  const times = Array.from({ length: 17 }, (_, index) => frameMs * index);
  const frames = (level: keyof typeof PERFORMANCE_LEVELS, reducedMotion = false) =>
    times.map((time) => fireFrame({ ...PERFORMANCE_LEVELS[level], reducedMotion }, 8, frameMs, time, 0));
  expect(frames('full')).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 0, 1, 2, 3, 4, 5, 6, 7, 0]);
  expect(frames('balanced')).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 0]);
  expect(frames('eco')).toEqual(times.map(() => 0));
  expect(frames('full', true)).toEqual(times.map(() => 0));
});

it('changes the light with the flame in Full only', () => {
  const glows = (level: keyof typeof PERFORMANCE_LEVELS) =>
    [0, 1, 2, 3, 4, 5, 6, 7].map((frame) => fireGlow({ ...PERFORMANCE_LEVELS[level], reducedMotion: false }, frame, 'night', false));
  expect(new Set(glows('full')).size).toBe(8);
  expect(new Set(glows('balanced'))).toEqual(new Set([0.75]));
  expect(new Set(glows('eco'))).toEqual(new Set([0.75]));
  const eco = { ...PERFORMANCE_LEVELS.eco, reducedMotion: false };
  expect(fireGlow(eco, 0, 'day', false)).toBe(0);
  expect(fireGlow(eco, 0, 'day', true)).toBe(0.45);
  expect(fireGlow(eco, 0, 'night', true)).toBe(0.85);
});
