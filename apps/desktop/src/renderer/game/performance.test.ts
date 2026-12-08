import { describe, expect, it } from 'vitest';
import { chooseLevel, particleCount, PERFORMANCE_LEVELS } from './performance.js';
import { rainCount, RAIN_CAP, RAIN_STATIC_CAP } from './rain-field.js';

describe('performance levels', () => {
  it('defines the render rates and ambience for each level', () => {
    expect(PERFORMANCE_LEVELS).toEqual({
      full: { activeFps: 60, ambientFps: 20, treeSway: true, shimmerCalm: 1, animatedProps: true, fireFrameScale: 1, fireFlicker: true, weatherParticles: 1, butterflies: 24, smoothTreeFade: true },
      balanced: { activeFps: 30, ambientFps: 12, treeSway: true, shimmerCalm: 0.6, animatedProps: true, fireFrameScale: 2, fireFlicker: false, weatherParticles: 0.5, butterflies: 24, smoothTreeFade: true },
      eco: { activeFps: 20, ambientFps: 6, treeSway: false, shimmerCalm: 0, animatedProps: false, fireFrameScale: 1, fireFlicker: false, weatherParticles: 0.25, butterflies: 8, smoothTreeFade: false },
    });
  });

  it('honors manual choices regardless of the machine', () => {
    expect(chooseLevel('full', { onBattery: true, processors: 2, memoryGb: 2 })).toBe('full');
    expect(chooseLevel('eco', {})).toBe('eco');
    expect(chooseLevel('balanced', {})).toBe('balanced');
  });

  it('picks Eco on battery regardless of hardware', () => {
    expect(chooseLevel('automatic', { onBattery: true, processors: 12, memoryGb: 32 })).toBe('eco');
  });

  it('requires both thresholds for Full when plugged in', () => {
    expect(chooseLevel('automatic', { onBattery: false, processors: 8, memoryGb: 8 })).toBe('full');
    expect(chooseLevel('automatic', { onBattery: false, processors: 7, memoryGb: 32 })).toBe('balanced');
    expect(chooseLevel('automatic', { onBattery: false, processors: 12, memoryGb: 7.9 })).toBe('balanced');
  });

  it('defaults missing measurements independently', () => {
    expect(chooseLevel('automatic', {})).toBe('full');
    expect(chooseLevel('automatic', { processors: 4 })).toBe('balanced');
    expect(chooseLevel('automatic', { memoryGb: 4 })).toBe('balanced');
  });

  it.each([
    ['full', RAIN_CAP, RAIN_STATIC_CAP, 9],
    ['balanced', 180, 45, 5],
    ['eco', 90, 23, 3],
  ] as const)('applies the %s particle budget to capped rain, still rain and fog', (level, rain, stillRain, fog) => {
    const fraction = PERFORMANCE_LEVELS[level].weatherParticles;
    expect(rainCount(1, 2000, 2000, 1, false, fraction)).toBe(rain);
    expect(rainCount(1, 2000, 2000, 1, true, fraction)).toBe(stillRain);
    expect(particleCount(9, fraction)).toBe(fog);
    expect(particleCount(0, fraction)).toBe(0);
    expect(particleCount(1, fraction)).toBe(1);
  });
});
