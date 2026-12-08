import { describe, expect, it } from 'vitest';
import { seededRandom } from '../game/weather-model.js';
import { FakeContext, silentBuffer } from './fake-context.js';
import { HAMMER_BLOW, PICK_BLOW, blowRate, chooseBlow, playRecordedBlow } from './recorded-blow.js';

const sound = silentBuffer(0.7, 8000);

describe('recorded blows', () => {
  it('never chooses the same blow twice in a row, and uses all of them', () => {
    for (const count of [2, 3]) {
      const random = seededRandom(7);
      const blows = Array.from({ length: count }, () => sound);
      let last = -1;
      const used = new Set<number>();
      for (let i = 0; i < 200; i++) {
        const next = chooseBlow(blows, last, random);
        expect(next).not.toBe(last);
        expect(next).toBeGreaterThanOrEqual(0);
        used.add(next);
        last = next;
      }
      expect(used.size).toBe(count);
    }
  });

  it('chooses only loaded blows, and none before any has loaded', () => {
    expect(chooseBlow([undefined, undefined, undefined], -1, () => 0.5)).toBe(-1);
    expect(chooseBlow([undefined, sound, undefined], -1, () => 0.9)).toBe(1);
    expect(chooseBlow([sound, undefined, sound], 0, () => 0)).toBe(2);
    expect(chooseBlow([undefined, sound, undefined], 1, () => 0)).toBe(1);
  });

  it('plays the pick between 0.9 and 1.02 and the hammer between 0.92 and 1.06', () => {
    expect(blowRate(PICK_BLOW, () => 0)).toBe(0.9);
    expect(blowRate(PICK_BLOW, () => 0.999999)).toBeCloseTo(1.02, 5);
    expect(blowRate(HAMMER_BLOW, () => 0)).toBe(0.92);
    expect(blowRate(HAMMER_BLOW, () => 0.999999)).toBeCloseTo(1.06, 5);
    const random = seededRandom(3);
    for (let i = 0; i < 100; i++) {
      const rate = blowRate(HAMMER_BLOW, random);
      expect(rate).toBeGreaterThanOrEqual(0.92);
      expect(rate).toBeLessThan(1.06);
    }
  });

  it('plays the blow once at its share of the placement gain, panned, ending when the blow ends', () => {
    for (const blow of [PICK_BLOW, HAMMER_BLOW]) {
      const ctx = new FakeContext();
      const played = playRecordedBlow(ctx, ctx.destination, 1, blow, 0.5, -0.4, 0.95, sound);
      const source = ctx.sources[0];
      expect(source?.loop).toBe(false);
      expect(source?.buffer).toBe(sound);
      expect(source?.playbackRate.value).toBe(0.95);
      expect(source?.startedAt).toBe(1);
      expect(ctx.gains[0]?.gain.value).toBe(blow.gain * 0.5);
      expect(ctx.panners[0]?.pan.value).toBe(-0.4);
      expect(played.endAt).toBeCloseTo(1 + 0.7 / 0.95 + 0.02);
    }
    expect(HAMMER_BLOW.gain).toBe(0.22);
  });
});
