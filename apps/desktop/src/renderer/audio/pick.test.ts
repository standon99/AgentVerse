import { describe, expect, it } from 'vitest';
import { seededRandom } from '../game/weather-model.js';
import { FakeContext, silentBuffer } from './fake-context.js';
import { PICK_GAIN, PICK_RATE_MAX, PICK_RATE_MIN, choosePick, pickRate, playPick } from './pick.js';

const blow = silentBuffer(0.7, 8000);

describe('pick blows', () => {
  it('never chooses the same blow twice in a row, and uses all three', () => {
    const random = seededRandom(7);
    const blows = [blow, blow, blow];
    let last = -1;
    const used = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const next = choosePick(blows, last, random);
      expect(next).not.toBe(last);
      expect(next).toBeGreaterThanOrEqual(0);
      used.add(next);
      last = next;
    }
    expect([...used].sort()).toEqual([0, 1, 2]);
  });

  it('chooses only loaded blows, and none before any has loaded', () => {
    expect(choosePick([undefined, undefined, undefined], -1, () => 0.5)).toBe(-1);
    expect(choosePick([undefined, blow, undefined], -1, () => 0.9)).toBe(1);
    expect(choosePick([blow, undefined, blow], 0, () => 0)).toBe(2);
    expect(choosePick([undefined, blow, undefined], 1, () => 0)).toBe(1);
  });

  it('plays at a rate between 0.9 and 1.02', () => {
    expect(pickRate(() => 0)).toBe(PICK_RATE_MIN);
    expect(pickRate(() => 0.999999)).toBeCloseTo(PICK_RATE_MAX, 5);
    const random = seededRandom(3);
    for (let i = 0; i < 100; i++) {
      const rate = pickRate(random);
      expect(rate).toBeGreaterThanOrEqual(0.9);
      expect(rate).toBeLessThan(1.02);
    }
  });

  it('plays the blow once at its share of the placement gain, panned, ending when the blow ends', () => {
    const ctx = new FakeContext();
    const played = playPick(ctx, ctx.destination, 1, 0.5, -0.4, 0.95, blow);
    const source = ctx.sources[0];
    expect(source?.loop).toBe(false);
    expect(source?.buffer).toBe(blow);
    expect(source?.playbackRate.value).toBe(0.95);
    expect(source?.startedAt).toBe(1);
    expect(ctx.gains[0]?.gain.value).toBe(PICK_GAIN * 0.5);
    expect(ctx.panners[0]?.pan.value).toBe(-0.4);
    expect(played.endAt).toBeCloseTo(1 + 0.7 / 0.95 + 0.02);
  });
});
