import type { DayPhaseName, WeatherName } from '@agent-village/protocol';

/** Pure logic of the sky: how much of each effect is showing, how it eases, and how it mixes into one veil. */

/** Every change of level is shown in this many visible steps (never a smooth ramp). */
export const SKY_STEPS = 6;
/** Weather fades in and out over this long. */
export const WEATHER_RAMP_MS = 2000;
/** The time-of-day tint steps between phases over this long. */
export const DAY_RAMP_MS = 3000;

/** How much of each effect shows, 0 to 1. */
export interface SkyLevels {
  /** Rain streaks: how dense. */
  rain: number;
  /** How far the rain leans, as horizontal pixels per vertical pixel. */
  slant: number;
  fog: number;
  /** A cool dimming: cloud, rain and storm. */
  shade: number;
  /** A pale lightening: fog. */
  mist: number;
  /** Whether lightning may strike (1 only in a storm). */
  lightning: number;
  dawn: number;
  dusk: number;
  night: number;
  /** How brightly lamp posts glow. */
  lamps: number;
}

export type SkyChannel = keyof SkyLevels;

const WEATHER_CHANNELS: readonly SkyChannel[] = ['rain', 'slant', 'fog', 'shade', 'mist', 'lightning'];
const DAY_CHANNELS: readonly SkyChannel[] = ['dawn', 'dusk', 'night', 'lamps'];
const ALL_CHANNELS: readonly SkyChannel[] = [...WEATHER_CHANNELS, ...DAY_CHANNELS];

export function emptyLevels(): SkyLevels {
  return { rain: 0, slant: 0, fog: 0, shade: 0, mist: 0, lightning: 0, dawn: 0, dusk: 0, night: 0, lamps: 0 };
}

/**
 * What each weather looks like. Rain and storm differ only in amounts, so going from one to the
 * other ramps the same effect up or down instead of starting a new one.
 */
const WEATHER_LEVELS: Readonly<Record<WeatherName, Pick<SkyLevels, 'rain' | 'slant' | 'fog' | 'shade' | 'mist' | 'lightning'>>> = {
  clear: { rain: 0, slant: 0.4, fog: 0, shade: 0, mist: 0, lightning: 0 },
  cloudy: { rain: 0, slant: 0.4, fog: 0, shade: 0.35, mist: 0, lightning: 0 },
  rain: { rain: 0.55, slant: 0.4, fog: 0, shade: 0.6, mist: 0, lightning: 0 },
  storm: { rain: 1, slant: 0.6, fog: 0, shade: 1, mist: 0, lightning: 1 },
  fog: { rain: 0, slant: 0.4, fog: 1, shade: 0.1, mist: 1, lightning: 0 },
};

const DAY_LEVELS: Readonly<Record<DayPhaseName, Pick<SkyLevels, 'dawn' | 'dusk' | 'night' | 'lamps'>>> = {
  dawn: { dawn: 1, dusk: 0, night: 0, lamps: 0.5 },
  day: { dawn: 0, dusk: 0, night: 0, lamps: 0 },
  dusk: { dawn: 0, dusk: 1, night: 0, lamps: 0.7 },
  night: { dawn: 0, dusk: 0, night: 1, lamps: 1 },
};

/** Writes the levels a weather and time of day settle at into `out`. */
export function skyTarget(weather: WeatherName, phase: DayPhaseName, out: SkyLevels): SkyLevels {
  Object.assign(out, WEATHER_LEVELS[weather], DAY_LEVELS[phase]);
  return out;
}

/** True for clear daytime: nothing to draw, so nothing is. */
export function isNeutral(levels: SkyLevels): boolean {
  return ALL_CHANNELS.every((channel) => channel === 'slant' || levels[channel] === 0);
}

export function quantise(value: number): number {
  return Math.round(value * SKY_STEPS) / SKY_STEPS;
}

/**
 * The levels now, moving toward a target at a steady pace (a whole change takes the ramp time) so
 * that a weather never pops. What is drawn uses the quantised values, so a change shows in steps.
 */
export class SkyBlend {
  readonly levels: SkyLevels = emptyLevels();

  /** Moves on by `deltaMs`; true when anything changed. */
  step(target: SkyLevels, deltaMs: number): boolean {
    let changed = false;
    for (const channel of WEATHER_CHANNELS) changed = this.move(channel, target[channel], deltaMs / WEATHER_RAMP_MS) || changed;
    for (const channel of DAY_CHANNELS) changed = this.move(channel, target[channel], deltaMs / DAY_RAMP_MS) || changed;
    return changed;
  }

  /** Jumps to the target (the first frame, and reduced motion). */
  snap(target: SkyLevels): boolean {
    let changed = false;
    for (const channel of ALL_CHANNELS) {
      if (this.levels[channel] !== target[channel]) {
        this.levels[channel] = target[channel];
        changed = true;
      }
    }
    return changed;
  }

  isAt(target: SkyLevels): boolean {
    return ALL_CHANNELS.every((channel) => this.levels[channel] === target[channel]);
  }

  /** One number that changes exactly when something visible does: the levels, in steps. */
  key(): number {
    let key = 0;
    for (const channel of ALL_CHANNELS) key = key * (SKY_STEPS + 1) + Math.round(this.levels[channel] * SKY_STEPS);
    return key;
  }

  /** A level as it is shown: in whole steps. */
  shown(channel: SkyChannel): number {
    return quantise(this.levels[channel]);
  }

  private move(channel: SkyChannel, goal: number, amount: number): boolean {
    const now = this.levels[channel];
    if (now === goal) return false;
    this.levels[channel] = now < goal ? Math.min(goal, now + amount) : Math.max(goal, now - amount);
    return true;
  }
}

/** A flat colour laid over the whole view. */
export interface Veil {
  /** 0xRRGGBB */
  readonly colour: number;
  readonly alpha: number;
}

/** Theme colours of the tints, as numbers. */
export interface SkyColours {
  readonly shade: number;
  readonly mist: number;
  readonly dawn: number;
  readonly dusk: number;
  readonly night: number;
}

/** The most opaque a tint at full strength is. Night is dark but never hides a villager. */
export const TINT_ALPHA = { shade: 0.34, mist: 0.24, dawn: 0.16, dusk: 0.2, night: 0.36 } as const;
/** Weather and night together never cover more than this. */
export const MAX_VEIL = 0.55;

/** Lays layers over each other (first at the bottom) as one colour and alpha. */
export function composeVeil(layers: readonly Veil[]): Veil {
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  for (const layer of layers) {
    if (layer.alpha <= 0) continue;
    const lr = (layer.colour >> 16) & 255;
    const lg = (layer.colour >> 8) & 255;
    const lb = layer.colour & 255;
    const out = layer.alpha + a * (1 - layer.alpha);
    r = (lr * layer.alpha + r * a * (1 - layer.alpha)) / out;
    g = (lg * layer.alpha + g * a * (1 - layer.alpha)) / out;
    b = (lb * layer.alpha + b * a * (1 - layer.alpha)) / out;
    a = out;
  }
  return { colour: (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b), alpha: Math.min(MAX_VEIL, a) };
}

/** The one veil for the levels shown now: time of day beneath, weather above. */
export function skyVeil(shown: (channel: SkyChannel) => number, colours: SkyColours): Veil {
  return composeVeil([
    { colour: colours.night, alpha: TINT_ALPHA.night * shown('night') },
    { colour: colours.dawn, alpha: TINT_ALPHA.dawn * shown('dawn') },
    { colour: colours.dusk, alpha: TINT_ALPHA.dusk * shown('dusk') },
    { colour: colours.mist, alpha: TINT_ALPHA.mist * shown('mist') },
    { colour: colours.shade, alpha: TINT_ALPHA.shade * shown('shade') },
  ]);
}

/** A theme colour (#rgb or #rrggbb) as a number; a mid grey when it cannot be read. */
export function parseColour(text: string): number {
  const hex = text.trim().replace('#', '');
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  return /^[0-9a-fA-F]{6}$/.test(full) ? parseInt(full, 16) : 0x808080;
}

/** A small seeded generator (mulberry32): the same seed gives the same weather pattern. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface StrikePattern {
  readonly distant: boolean;
  readonly durationMs: number;
  readonly flickers: readonly { timeMs: number; widthMs: number; brightness: number }[];
}

const AFTERGLOW_MS = 250;

/** A strike's flickers, before the afterglow. */
export function strikePattern(seed: number): StrikePattern {
  const random = seededRandom(seed);
  if (random() < 1 / 3) {
    const durationMs = 280 + random() * 200;
    return { distant: true, durationMs, flickers: [{ timeMs: 0, widthMs: durationMs, brightness: 0.12 + random() * 0.18 }] };
  }
  const count = 1 + Math.floor(random() * 4);
  const durationMs = 150 + (count - 1) * 90 + random() * (450 - (count - 1) * 90);
  const slot = durationMs / count;
  const peak = random() < 0.7 ? 0 : Math.min(1, count - 1);
  const flickers = Array.from({ length: count }, (_, index) => {
    const timeMs = index === 0 ? 0 : slot * (index + random() * 0.2);
    return {
      timeMs,
      widthMs: index === count - 1 ? durationMs - timeMs : slot * (0.55 + random() * 0.2),
      brightness: index === peak ? 0.8 + random() * 0.2 : 0.25 + random() * 0.46,
    };
  });
  return { distant: false, durationMs, flickers };
}

export function flashBrightness(pattern: StrikePattern, msSinceStrike: number): number {
  if (msSinceStrike < 0 || msSinceStrike >= pattern.durationMs + AFTERGLOW_MS) return 0;
  const last = pattern.flickers[pattern.flickers.length - 1]!;
  if (msSinceStrike >= pattern.durationMs) {
    return last.brightness * 0.15 * (1 - (msSinceStrike - pattern.durationMs) / AFTERGLOW_MS);
  }
  for (const { timeMs, widthMs, brightness } of pattern.flickers) {
    const progress = (msSinceStrike - timeMs) / widthMs;
    if (progress < 0 || progress >= 1) continue;
    return brightness * (pattern.distant
      ? Math.min(1, progress * 4, 0.15 + (1 - progress) * 1.5)
      : Math.min(1, 0.15 + (1 - progress) * 2));
  }
  return 0;
}

/** A seeded schedule with ordinary gaps, short clusters, and a long quiet tail. */
export class LightningClock {
  private readonly random: () => number;
  private untilNext: number;
  private followUps = 0;
  private strike: StrikePattern | undefined;
  private age = 0;

  constructor(seed: number) {
    this.random = seededRandom(seed);
    this.untilNext = this.gap();
  }

  /** Brightness now. Only storm time counts toward the next strike. */
  step(deltaMs: number, stormy: boolean): number {
    if (!stormy) {
      this.strike = undefined;
      return 0;
    }
    this.untilNext -= deltaMs;
    this.age += deltaMs;
    while (this.untilNext <= 0) {
      this.strike = strikePattern(Math.floor(this.random() * 2 ** 32));
      this.age = -this.untilNext;
      this.untilNext += this.gap();
    }
    if (!this.strike) return 0;
    if (this.age >= this.strike.durationMs + AFTERGLOW_MS) {
      this.strike = undefined;
      return 0;
    }
    return flashBrightness(this.strike, this.age);
  }

  private gap(): number {
    if (this.followUps > 0) {
      this.followUps--;
      return 1100 + this.random() * 1300;
    }
    const kind = this.random();
    if (kind < 0.18) {
      this.followUps = this.random() < 0.65 ? 0 : 1;
      return 1100 + this.random() * 1300;
    }
    const draw = this.random();
    if (kind < 0.28) return 30_000 + Math.min(75_000, -Math.log1p(-draw) * 26_000);
    return 6000 + draw ** 1.5 * 24_000;
  }
}

/** A band drifts until its left edge leaves the map, then enters from the other side. */
export function fogBandX(phase: number, speed: number, elapsedMs: number, mapWidth: number, bandWidth: number): number {
  const period = mapWidth + bandWidth;
  const position = phase * period + (elapsedMs / 1000) * speed;
  return ((position % period) + period) % period - bandWidth;
}

/** Projects a world-space band and skips it when its rectangle misses the viewport. */
export function fogOnScreen(
  x: number, y: number, width: number, height: number,
  view: { width: number; height: number; zoom: number; offsetX: number },
  offsetY: number,
): { x: number; y: number } | undefined {
  const left = x * view.zoom + view.offsetX;
  const top = y * view.zoom + offsetY;
  if (left >= view.width || top >= view.height || left + width * view.zoom <= 0 || top + height * view.zoom <= 0) return undefined;
  return { x: left, y: top };
}

/** The x offsets (from the tip, 0 or less) of each row of a rain streak, top to bottom. */
export function streakOffsets(length: number, slant: number): number[] {
  return Array.from({ length }, (_, row) => 0 - Math.round((length - 1 - row) * slant));
}
