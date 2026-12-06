import { describe, expect, it } from 'vitest';
import {
  DAY_RAMP_MS,
  LIGHTNING_MAX_GAP_MS,
  LIGHTNING_MIN_GAP_MS,
  LightningClock,
  MAX_VEIL,
  SKY_STEPS,
  SkyBlend,
  WEATHER_RAMP_MS,
  composeVeil,
  emptyLevels,
  fogBandX,
  isNeutral,
  parseColour,
  skyTarget,
  skyVeil,
  streakOffsets,
  type SkyColours,
} from './weather-model.js';

const colours: SkyColours = { shade: 0x1f2c4a, mist: 0xdfe6e4, dawn: 0xf2a07a, dusk: 0xe8843c, night: 0x121d45 };
const target = (weather: Parameters<typeof skyTarget>[0], phase: Parameters<typeof skyTarget>[1] = 'day') => skyTarget(weather, phase, emptyLevels());

describe('sky levels', () => {
  it('is neutral in clear daytime only', () => {
    expect(isNeutral(target('clear'))).toBe(true);
    expect(isNeutral(target('clear', 'night'))).toBe(false);
    expect(isNeutral(target('cloudy'))).toBe(false);
  });

  it('ramps rain into a storm rather than starting over', () => {
    const blend = new SkyBlend();
    blend.snap(target('rain'));
    const before = blend.levels.rain;
    blend.step(target('storm'), 500);
    expect(blend.levels.rain).toBeGreaterThan(before);
    expect(blend.levels.rain).toBeLessThan(1);
    expect(blend.levels.slant).toBeGreaterThan(0.4);
  });

  it('takes the ramp time to fade in, in a few steps, and then is at rest', () => {
    const blend = new SkyBlend();
    const goal = target('storm');
    const seen = new Set<number>();
    for (let t = 0; t < WEATHER_RAMP_MS; t += 100) {
      blend.step(goal, 100);
      seen.add(blend.key());
    }
    expect(blend.isAt(goal)).toBe(true);
    expect(blend.step(goal, 100)).toBe(false);
    // Visible changes are few: well under one per 100 ms frame of the ramp.
    expect(seen.size).toBeLessThanOrEqual(SKY_STEPS * 2 + 2);
    expect(seen.size).toBeGreaterThan(2);
  });

  it('steps the time of day over a few seconds and fades back out', () => {
    const blend = new SkyBlend();
    blend.step(target('clear', 'night'), DAY_RAMP_MS / 2);
    expect(blend.levels.night).toBeCloseTo(0.5, 9);
    blend.step(target('clear', 'day'), DAY_RAMP_MS);
    expect(blend.levels.night).toBe(0);
  });

  it('shows levels in whole steps', () => {
    const blend = new SkyBlend();
    blend.step(target('storm'), 400);
    expect(blend.shown('rain') * SKY_STEPS).toBeCloseTo(Math.round(blend.shown('rain') * SKY_STEPS), 9);
  });
});

describe('sky veil', () => {
  it('is nothing in clear daytime', () => {
    expect(skyVeil(() => 0, colours).alpha).toBe(0);
  });

  it('never covers more than the cap, even in a night storm', () => {
    const veil = skyVeil(() => 1, colours);
    expect(veil.alpha).toBeLessThanOrEqual(MAX_VEIL);
    const night = skyVeil((c) => (c === 'night' ? 1 : 0), colours);
    expect(night.alpha).toBeLessThan(0.4);
  });

  it('mixes colours by their alpha', () => {
    const veil = composeVeil([{ colour: 0xff0000, alpha: 0.2 }, { colour: 0x0000ff, alpha: 0.3 }]);
    expect(veil.alpha).toBeCloseTo(0.44, 9);
    expect(veil.colour & 255).toBeGreaterThan((veil.colour >> 16) & 255);
  });

  it('reads theme colours', () => {
    expect(parseColour('#1f2c4a')).toBe(0x1f2c4a);
    expect(parseColour('#abc')).toBe(0xaabbcc);
    expect(parseColour('nonsense')).toBe(0x808080);
  });
});

describe('lightning', () => {
  const run = (seed: number, totalMs: number, stormy = true): { at: number; strength: number }[] => {
    const clock = new LightningClock(seed);
    const events: { at: number; strength: number }[] = [];
    let was = 0;
    for (let t = 0; t < totalMs; t += 25) {
      const s = clock.step(25, stormy);
      // A double flash is one strike: a flash soon after the last one is part of it.
      const last = events[events.length - 1];
      if (s > 0 && was === 0 && (!last || t - last.at > 400)) events.push({ at: t, strength: s });
      was = s;
    }
    return events;
  };

  it('is the same for the same seed and differs for another', () => {
    expect(run(7, 120_000)).toEqual(run(7, 120_000));
    expect(run(7, 120_000)).not.toEqual(run(8, 120_000));
  });

  it('strikes several seconds apart', () => {
    const events = run(3, 200_000);
    expect(events.length).toBeGreaterThan(5);
    expect(events[0]?.at).toBeGreaterThanOrEqual(LIGHTNING_MIN_GAP_MS - 25);
    for (let i = 1; i < events.length; i++) {
      const gap = (events[i]?.at ?? 0) - (events[i - 1]?.at ?? 0);
      expect(gap).toBeGreaterThanOrEqual(LIGHTNING_MIN_GAP_MS - 300);
      expect(gap).toBeLessThanOrEqual(LIGHTNING_MAX_GAP_MS + 500);
    }
  });

  it('never flashes outside a storm', () => {
    expect(run(3, 200_000, false)).toEqual([]);
  });
});

describe('fog and rain shapes', () => {
  it('moves fog steadily and wraps it off screen', () => {
    const a = fogBandX(0.2, 20, 0, 0, 1000, 300);
    const b = fogBandX(0.2, 20, 1000, 0, 1000, 300);
    expect(b - a).toBeCloseTo(20, 9);
    for (let t = 0; t < 200_000; t += 1000) {
      const x = fogBandX(0.9, 20, t, -137, 1000, 300);
      expect(x).toBeGreaterThanOrEqual(-300);
      expect(x).toBeLessThan(700);
    }
  });

  it('leans a streak by its slant, ending on the tip', () => {
    const offsets = streakOffsets(10, 0.5);
    expect(offsets).toHaveLength(10);
    expect(offsets[9]).toBe(0);
    expect(offsets[0]).toBe(-Math.round(4.5));
  });
});
