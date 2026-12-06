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

/** One lightning flash: how bright (0 to 1) for how long, in order. */
const FLASH_SINGLE: readonly (readonly [number, number])[] = [[70, 1]];
const FLASH_DOUBLE: readonly (readonly [number, number])[] = [[70, 1], [60, 0], [70, 0.6]];
/** Strikes come this far apart, in milliseconds. */
export const LIGHTNING_MIN_GAP_MS = 5000;
export const LIGHTNING_MAX_GAP_MS = 14000;

/**
 * When lightning flashes: seeded gaps of several seconds, and a flash is one short brightening or
 * two. It only counts down while a storm is on, and reduced motion never calls it.
 */
export class LightningClock {
  private readonly random: () => number;
  private untilNext: number;
  private flash: readonly (readonly [number, number])[] | undefined;
  private index = 0;
  private left = 0;

  constructor(seed: number) {
    this.random = seededRandom(seed);
    this.untilNext = this.gap();
  }

  /** Brightness of the flash now, 0 when there is none. */
  step(deltaMs: number, stormy: boolean): number {
    if (!stormy) {
      this.flash = undefined;
      return 0;
    }
    let remaining = deltaMs;
    if (!this.flash) {
      this.untilNext -= remaining;
      if (this.untilNext > 0) return 0;
      remaining = -this.untilNext;
      this.flash = this.random() < 0.5 ? FLASH_SINGLE : FLASH_DOUBLE;
      this.index = 0;
      this.left = (this.flash[0] as readonly [number, number])[0];
    }
    this.left -= remaining;
    while (this.left <= 0) {
      this.index++;
      const next = this.flash[this.index];
      if (!next) {
        this.flash = undefined;
        this.untilNext = this.gap();
        return 0;
      }
      this.left += next[0];
    }
    return (this.flash[this.index] as readonly [number, number])[1];
  }

  private gap(): number {
    return LIGHTNING_MIN_GAP_MS + this.random() * (LIGHTNING_MAX_GAP_MS - LIGHTNING_MIN_GAP_MS);
  }
}

/** Where a fog band is on the horizontal axis: it drifts at `speed` and wraps just off screen. */
export function fogBandX(phase: number, speed: number, elapsedMs: number, shift: number, period: number, bandWidth: number): number {
  const raw = phase * period + (elapsedMs / 1000) * speed + shift;
  return ((raw % period) + period) % period - bandWidth;
}

/** The x offsets (from the tip, 0 or less) of each row of a rain streak, top to bottom. */
export function streakOffsets(length: number, slant: number): number[] {
  return Array.from({ length }, (_, row) => 0 - Math.round((length - 1 - row) * slant));
}
