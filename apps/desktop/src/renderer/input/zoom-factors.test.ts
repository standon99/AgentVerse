import { describe, expect, it } from 'vitest';
import { NOTCH_FACTOR, notchFactor, pinchFactor } from './zoom-factors.js';

describe('zoom factors', () => {
  it('multiplies by a fixed factor per notch, and undoes it', () => {
    expect(notchFactor('in')).toBe(NOTCH_FACTOR);
    expect(notchFactor('in') * notchFactor('out')).toBeCloseTo(1, 12);
  });

  it('follows a pinch in proportion to its delta', () => {
    expect(pinchFactor(0)).toBe(1);
    expect(pinchFactor(-4)).toBeGreaterThan(1);
    expect(pinchFactor(4)).toBeLessThan(1);
    expect(pinchFactor(-2) * pinchFactor(-2)).toBeCloseTo(pinchFactor(-4), 12);
  });

  it('caps one event so a Ctrl-wheel step stays modest', () => {
    expect(pinchFactor(-1000)).toBe(pinchFactor(-25));
    expect(pinchFactor(1000)).toBe(pinchFactor(25));
  });
});
