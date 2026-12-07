import type { DayPhaseName, WeatherName } from '@agentverse/protocol';

/**
 * Which ambient layers should be heard, and how strongly, for the weather and
 * time of day the screen is showing. Levels are 0 to 1. `birdPace` stretches
 * the gaps between phrases: 1 is a 2 to 8 second gap, dawn is higher so the
 * garden is busier. Rain's `body` is the low layer, which is what makes a
 * storm fuller than rain.
 */
export interface AmbientLevels {
  rain: number;
  body: number;
  birds: number;
  crickets: number;
  birdPace: number;
}

/** A weather change crosses the whole 0 to 1 range in this long, matching the sky. */
export const AMBIENT_RAMP_MS = 2000;

export function emptyAmbient(): AmbientLevels {
  return { rain: 0, body: 0, birds: 0, crickets: 0, birdPace: 0 };
}

/**
 * Writes the settled levels for one weather and phase. Rain and storm silence
 * birds and crickets. Fog silences birds. Crickets are dusk and night only.
 * Cloudy birds are quieter than clear birds; dawn is busier than day.
 */
export function ambientTarget(weather: WeatherName, phase: DayPhaseName, out: AmbientLevels): AmbientLevels {
  out.rain = 0;
  out.body = 0;
  out.birds = 0;
  out.crickets = 0;
  out.birdPace = 0;
  if (weather === 'rain') {
    out.rain = 0.62;
    out.body = 0.3;
    return out;
  }
  if (weather === 'storm') {
    out.rain = 1;
    out.body = 1;
    return out;
  }
  if (weather !== 'fog' && (phase === 'dawn' || phase === 'day')) {
    const cloudy = weather === 'cloudy';
    out.birds = phase === 'dawn' ? (cloudy ? 0.4 : 0.8) : cloudy ? 0.28 : 0.55;
    out.birdPace = phase === 'dawn' ? 1.75 : 1;
    return out;
  }
  if (phase === 'dusk' || phase === 'night') out.crickets = phase === 'night' ? 0.82 : 0.7;
  return out;
}

function move(now: number, goal: number, amount: number): number {
  if (now === goal || amount <= 0) return now;
  return now < goal ? Math.min(goal, now + amount) : Math.max(goal, now - amount);
}

/** Moves `levels` toward the target for `weather` and `phase`. A full swing takes `AMBIENT_RAMP_MS`. */
export class AmbientBlend {
  readonly levels: AmbientLevels = emptyAmbient();
  private readonly goal: AmbientLevels = emptyAmbient();

  step(weather: WeatherName, phase: DayPhaseName, deltaMs: number): void {
    ambientTarget(weather, phase, this.goal);
    const amount = deltaMs / AMBIENT_RAMP_MS;
    const levels = this.levels;
    levels.rain = move(levels.rain, this.goal.rain, amount);
    levels.body = move(levels.body, this.goal.body, amount);
    levels.birds = move(levels.birds, this.goal.birds, amount);
    levels.crickets = move(levels.crickets, this.goal.crickets, amount);
    levels.birdPace = move(levels.birdPace, this.goal.birdPace, amount);
  }
}
