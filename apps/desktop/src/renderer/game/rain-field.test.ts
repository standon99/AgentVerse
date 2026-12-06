import { describe, expect, it } from 'vitest';
import { DROP_STREAK, RAIN_CAP, RAIN_STATIC_CAP, RainField, rainCount, type RainView } from './rain-field.js';

const view = (over: Partial<RainView> = {}): RainView => ({ width: 1600, height: 900, scale: 2, slant: 0.4, waterAt: () => false, ...over });

describe('rainCount', () => {
  it('grows with the area and the level, and falls with bigger pixels', () => {
    expect(rainCount(1, 1600, 900, 2, false)).toBeGreaterThan(rainCount(1, 800, 450, 2, false));
    expect(rainCount(1, 1600, 900, 2, false)).toBeGreaterThan(rainCount(0.5, 1600, 900, 2, false));
    expect(rainCount(1, 1600, 900, 4, false)).toBeLessThan(rainCount(1, 1600, 900, 2, false));
    expect(rainCount(0, 1600, 900, 2, false)).toBe(0);
  });

  it('is capped firmly, and sparser when still', () => {
    expect(rainCount(1, 7680, 4320, 1, false)).toBe(RAIN_CAP);
    expect(rainCount(1, 7680, 4320, 1, true)).toBe(RAIN_STATIC_CAP);
    expect(rainCount(1, 1600, 900, 2, true)).toBeLessThan(rainCount(1, 1600, 900, 2, false));
  });
});

describe('RainField', () => {
  it('keeps every drop near the view and recycles them forever', () => {
    const field = new RainField(RAIN_CAP, 5);
    const v = view();
    field.scatter(200, v, false);
    const shapes = new Set<number>();
    for (let t = 0; t < 20_000; t += 50) {
      field.step(50, 200, v);
      for (let i = 0; i < 200; i++) {
        shapes.add(field.shape[i] as number);
        expect(field.y[i]).toBeLessThanOrEqual(v.height);
        expect(field.y[i]).toBeGreaterThanOrEqual(-110 * v.scale);
        expect(field.x[i]).toBeGreaterThanOrEqual(-110 * v.scale * v.slant - 1);
        expect(field.x[i]).toBeLessThanOrEqual(v.width + 110 * v.scale * v.slant + 1);
      }
    }
    // Streaks and both kinds of splash frame all appeared.
    expect(shapes.has(DROP_STREAK)).toBe(true);
    expect(shapes.size).toBeGreaterThanOrEqual(3);
  });

  it('is repeatable for a seed', () => {
    const a = new RainField(50, 9);
    const b = new RainField(50, 9);
    a.scatter(50, view(), false);
    b.scatter(50, view(), false);
    for (let i = 0; i < 10; i++) {
      a.step(33, 50, view());
      b.step(33, 50, view());
    }
    expect([...a.x]).toEqual([...b.x]);
  });

  it('draws a still picture with every drop in the air', () => {
    const field = new RainField(60, 2);
    field.scatter(60, view(), true);
    expect([...field.shape].every((s) => s === DROP_STREAK)).toBe(true);
  });
});
