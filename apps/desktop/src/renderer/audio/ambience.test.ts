import { describe, expect, it } from 'vitest';
import type { DayPhaseName, WeatherName } from '@agentverse/protocol';
import { AMBIENT_RAMP_MS, AmbientBlend, ambientTarget, emptyAmbient, type AmbientLevels } from './ambience.js';

const WEATHERS: readonly WeatherName[] = ['clear', 'cloudy', 'rain', 'storm', 'fog'];
const PHASES: readonly DayPhaseName[] = ['dawn', 'day', 'dusk', 'night'];

function levels(weather: WeatherName, phase: DayPhaseName): AmbientLevels {
  return ambientTarget(weather, phase, emptyAmbient());
}

describe('ambient targets', () => {
  it('gives rain a quieter hiss than a storm, and a storm a fuller body', () => {
    expect(levels('rain', 'day')).toEqual({ rain: 0.62, body: 0.3, birds: 0, crickets: 0, birdPace: 0 });
    expect(levels('storm', 'night')).toEqual({ rain: 1, body: 1, birds: 0, crickets: 0, birdPace: 0 });
  });

  it('plays birds only at dawn and day when clear or cloudy, quieter under cloud and busier at dawn', () => {
    expect(levels('clear', 'dawn')).toMatchObject({ birds: 0.8, birdPace: 1.75, crickets: 0, rain: 0 });
    expect(levels('clear', 'day')).toMatchObject({ birds: 0.55, birdPace: 1, crickets: 0 });
    expect(levels('cloudy', 'dawn').birds).toBeLessThan(levels('clear', 'dawn').birds);
    expect(levels('cloudy', 'day').birds).toBeLessThan(levels('clear', 'day').birds);
    expect(levels('cloudy', 'dawn').birdPace).toBeGreaterThan(levels('cloudy', 'day').birdPace);
  });

  it('silences birds in rain, storm and fog, and crickets in rain and storm', () => {
    for (const phase of PHASES) {
      for (const weather of ['rain', 'storm', 'fog'] as const) expect(levels(weather, phase).birds).toBe(0);
      for (const weather of ['rain', 'storm'] as const) expect(levels(weather, phase).crickets).toBe(0);
    }
    expect(levels('fog', 'dawn')).toEqual({ rain: 0, body: 0, birds: 0, crickets: 0, birdPace: 0 });
    expect(levels('clear', 'dusk')).toMatchObject({ birds: 0, crickets: 0.7, birdPace: 0 });
    expect(levels('clear', 'night')).toMatchObject({ crickets: 0.82 });
    expect(levels('fog', 'night').crickets).toBe(levels('clear', 'night').crickets);
  });

  it('never plays birds and crickets, or birds and rain, together', () => {
    for (const weather of WEATHERS) {
      for (const phase of PHASES) {
        const row = levels(weather, phase);
        expect(row.birds === 0 || row.crickets === 0).toBe(true);
        expect(row.rain === 0 || row.birds === 0).toBe(true);
        expect(row.birds === 0 || row.birdPace > 0).toBe(true);
      }
    }
  });
});

describe('ambient blend', () => {
  it('moves a whole step of rain across the ramp, and settles on the target', () => {
    const blend = new AmbientBlend();
    blend.step('storm', 'day', AMBIENT_RAMP_MS / 2);
    expect(blend.levels.rain).toBe(0.5);
    expect(blend.levels.body).toBe(0.5);
    blend.step('storm', 'day', AMBIENT_RAMP_MS / 2);
    expect(blend.levels).toEqual(levels('storm', 'day'));
  });

  it('eases back toward birds when the storm clears', () => {
    const blend = new AmbientBlend();
    blend.step('storm', 'day', AMBIENT_RAMP_MS);
    blend.step('clear', 'day', AMBIENT_RAMP_MS / 2);
    expect(blend.levels.rain).toBe(0.5);
    expect(blend.levels.birds).toBe(0.5);
    expect(blend.levels.birdPace).toBe(0.5);
    blend.step('clear', 'day', AMBIENT_RAMP_MS);
    expect(blend.levels).toEqual(levels('clear', 'day'));
  });
});
