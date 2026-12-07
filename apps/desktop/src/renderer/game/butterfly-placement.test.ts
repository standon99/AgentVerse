import { describe, expect, it } from 'vitest';
import { butterfliesFly, butterflySeed, butterflySlots, fillButterflyHomes, type ButterflyGround } from './butterfly-placement.js';
import { PERFORMANCE_LEVELS } from './performance.js';

const meadow: ButterflyGround = {
  width: 24, height: 24, groundAt: () => 'meadow', waterAt: () => 0, featureAt: () => undefined,
};

describe('butterfly placement', () => {
  it('places roughly one per six visible tiles, stably for a view and seed', () => {
    const bounds = { left: 2, top: 3, right: 8, bottom: 7 };
    const place = (seed: string) => {
      const homes = butterflySlots();
      const count = fillButterflyHomes(meadow, bounds, butterflySeed(seed), PERFORMANCE_LEVELS.full.butterflies, homes);
      return homes.slice(0, count);
    };
    const homes = place('village');
    expect(homes).toHaveLength(4);
    expect(new Set(homes.map(({ x, y }) => `${x},${y}`)).size).toBe(4);
    expect(homes.every(({ x, y }) => x >= 2 && x < 8 && y >= 3 && y < 7)).toBe(true);
    expect(place('village')).toEqual(homes);
    expect(place('other village')).not.toEqual(homes);
  });

  it('chooses flowers, growing and ripe crops, and dry open meadow', () => {
    const ground: ButterflyGround = {
      ...meadow,
      groundAt: (x) => x === 4 || x === 5 ? 'meadow' : 'grass',
      featureAt: (x) => {
        const kind = ['flowers', 'crop_growing', 'crop_ripe', 'crop_seedling'][x];
        return kind ? { kind } : undefined;
      },
      waterAt: (x) => x === 5 ? 1 : 0,
    };
    const homes = butterflySlots();
    const count = fillButterflyHomes(ground, { left: 0, top: 0, right: 6, bottom: 24 }, 42, 24, homes);
    expect(count).toBe(16);
    expect(homes.slice(0, count).every(({ x, flower }) => [0, 1, 2, 4].includes(x) && flower === (x === 0))).toBe(true);
  });

  it('caps Full and Balanced at 24 and Eco at 8', () => {
    const bounds = { left: 0, top: 0, right: 24, bottom: 24 };
    for (const [level, expected] of [['full', 24], ['balanced', 24], ['eco', 8]] as const) {
      expect(fillButterflyHomes(meadow, bounds, 1, PERFORMANCE_LEVELS[level].butterflies, butterflySlots())).toBe(expected);
    }
  });

  it('flies only during the day and only in clear or cloudy weather', () => {
    for (const phase of ['night', 'dawn', 'day', 'dusk'] as const) {
      for (const weather of ['clear', 'cloudy', 'rain', 'storm', 'fog'] as const) {
        expect(butterfliesFly(phase, weather)).toBe(phase === 'day' && (weather === 'clear' || weather === 'cloudy'));
      }
    }
  });
});
