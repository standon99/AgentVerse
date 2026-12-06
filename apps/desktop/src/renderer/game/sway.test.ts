import { expect, it } from 'vitest';
import { swayPhase, swayReach, swayShift, swaySkew } from './sway.js';

it.each([['clear', 1], ['cloudy', 1], ['rain', 2], ['storm', 3], ['fog', 0], ['unknown', 1]])('sets the reach for %s', (weather, reach) => {
  expect(swayReach(weather)).toBe(reach);
});

it('gives nearby tiles different stable phases in the unit interval', () => {
  expect(swayPhase(3, 7)).toBe(swayPhase(3, 7));
  const phases = [[3, 7], [4, 7], [3, 8], [-1, -2]].map(([x, y]) => swayPhase(x!, y!));
  expect(new Set(phases).size).toBe(phases.length);
  for (const phase of phases) {
    expect(phase).toBeGreaterThanOrEqual(0);
    expect(phase).toBeLessThan(1);
  }
});

it('samples a rounded 3.2-second cycle with the given phase', () => {
  expect(swayShift(3, 0, 0)).toBe(0);
  expect(swayShift(3, 800, 0)).toBe(3);
  expect(swayShift(3, 2400, 0)).toBe(-3);
  expect(swayShift(3, 4000, 0)).toBe(3);
  expect(swayShift(3, 0, 0.125)).toBe(2);
  expect(swayShift(0, 800, 0)).toBe(0);
});

it('converts signed pixel shifts to the corresponding angle', () => {
  expect(swaySkew(0, 80)).toBe(0);
  expect(Math.tan(swaySkew(3, 80)) * 80).toBeCloseTo(3);
  expect(Math.tan(swaySkew(-3, 80)) * 80).toBeCloseTo(-3);
});
