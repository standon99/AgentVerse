import { describe, expect, it } from 'vitest';
import {
  DAY_RAMP_MS,
  LightningClock,
  MAX_VEIL,
  SKY_STEPS,
  SkyBlend,
  WEATHER_RAMP_MS,
  composeVeil,
  emptyLevels,
  flashBrightness,
  fogBandX,
  fogOnScreen,
  isNeutral,
  parseColour,
  skyTarget,
  skyVeil,
  streakOffsets,
  strikePattern,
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
      if (s > 0 && was === 0 && (!last || t - last.at > 850)) events.push({ at: t, strength: s });
      was = s;
    }
    return events;
  };

  it('is the same for the same seed and differs for another', () => {
    expect(run(7, 120_000)).toEqual(run(7, 120_000));
    expect(run(7, 120_000)).not.toEqual(run(8, 120_000));
  });

  it('mostly waits 6 to 30 seconds, with clusters and occasional quiet minutes', () => {
    const events = run(3, 12_000_000);
    const gaps = events.slice(1).map(({ at }, i) => at - events[i]!.at);
    expect(gaps.filter((gap) => gap >= 6000 && gap <= 30_050).length).toBeGreaterThan(gaps.length * 0.6);
    expect(gaps.some((gap, i) => gap < 2500 && gaps[i + 1]! < 2500)).toBe(true);
    expect(gaps.some((gap) => gap > 60_000)).toBe(true);
  });

  it('draws reproducible flickers with an early peak and about one third distant', () => {
    expect(strikePattern(7)).toEqual(strikePattern(7));
    expect(strikePattern(7)).not.toEqual(strikePattern(8));
    let distant = 0;
    for (let seed = 0; seed < 600; seed++) {
      const pattern = strikePattern(seed);
      expect(pattern.durationMs).toBeGreaterThanOrEqual(150);
      expect(pattern.durationMs).toBeLessThanOrEqual(600);
      expect(pattern.flickers.length).toBeGreaterThanOrEqual(1);
      expect(pattern.flickers.length).toBeLessThanOrEqual(4);
      expect(pattern.flickers[0]?.timeMs).toBe(0);
      const peak = Math.max(...pattern.flickers.map((flicker) => flicker.brightness));
      expect(pattern.flickers.slice(0, 2).some((flicker) => flicker.brightness === peak)).toBe(true);
      let previousEnd = 0;
      for (const flicker of pattern.flickers) {
        expect(flicker.timeMs).toBeGreaterThanOrEqual(previousEnd);
        expect(flicker.widthMs).toBeGreaterThan(0);
        previousEnd = flicker.timeMs + flicker.widthMs;
      }
      expect(previousEnd).toBeCloseTo(pattern.durationMs);
      if (pattern.distant) {
        distant++;
        expect(pattern.flickers).toHaveLength(1);
        expect(peak).toBeLessThanOrEqual(0.3);
        expect(pattern.durationMs).toBeGreaterThanOrEqual(280);
      }
      for (let at = 0; at <= 900; at += 10) {
        const brightness = flashBrightness(pattern, at);
        expect(brightness).toBeGreaterThanOrEqual(0);
        expect(brightness).toBeLessThanOrEqual(1);
      }
      expect(flashBrightness(pattern, -1)).toBe(0);
      expect(flashBrightness(pattern, pattern.durationMs + 125)).toBeGreaterThan(0);
      expect(flashBrightness(pattern, pattern.durationMs + 250)).toBe(0);
    }
    expect(distant / 600).toBeGreaterThan(0.28);
    expect(distant / 600).toBeLessThan(0.39);
  });

  it('never flashes outside a storm', () => {
    expect(run(3, 200_000, false)).toEqual([]);
  });
});

describe('fog and rain shapes', () => {
  it('moves fog steadily in world space and wraps at the map edges', () => {
    expect(fogBandX(0.2, 20, 1000, 1000, 300) - fogBandX(0.2, 20, 0, 1000, 300)).toBeCloseTo(20);
    expect(fogBandX(0, 20, 65_000, 1000, 300)).toBe(-300);
    expect(fogBandX(0, -20, 500, 1000, 300)).toBe(990);
  });

  it('projects fog and keeps it over the same point when zooming about it', () => {
    const view = { width: 800, height: 600, zoom: 2, offsetX: -300 };
    const before = fogOnScreen(200, 100, 80, 40, view, -50);
    expect(before).toEqual({ x: 100, y: 150 });
    expect(fogOnScreen(200, 100, 80, 40, { ...view, zoom: 3, offsetX: -500 }, -150)).toEqual(before);
    expect(fogOnScreen(200, 100, 80, 40, { ...view, offsetX: -330 }, -70)).toEqual({ x: 70, y: 130 });
  });

  it('culls bands fully off screen and keeps an intersecting band', () => {
    const view = { width: 800, height: 600, zoom: 2, offsetX: 0 };
    expect(fogOnScreen(-40, 0, 40, 30, view, 0)).toBeUndefined();
    expect(fogOnScreen(400, 0, 40, 30, view, 0)).toBeUndefined();
    expect(fogOnScreen(0, -30, 40, 30, view, 0)).toBeUndefined();
    expect(fogOnScreen(0, 300, 40, 30, view, 0)).toBeUndefined();
    expect(fogOnScreen(-39, 299, 40, 30, view, 0)).toEqual({ x: -78, y: 598 });
  });

  it('leans a streak by its slant, ending on the tip', () => {
    const offsets = streakOffsets(10, 0.5);
    expect(offsets).toHaveLength(10);
    expect(offsets[9]).toBe(0);
    expect(offsets[0]).toBe(-Math.round(4.5));
  });
});
