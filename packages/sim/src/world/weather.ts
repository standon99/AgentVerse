import type { SeededRandom } from '../core/random.js';

export type WeatherKind = 'clear' | 'cloudy' | 'rain' | 'storm' | 'fog';
export const WEATHER_KINDS: readonly WeatherKind[] = ['clear', 'cloudy', 'rain', 'storm', 'fog'];

/** How often a kind of weather comes up and how long a spell of it lasts, in simulated minutes. Theme data. */
export interface WeatherOdds {
  readonly weight: number;
  readonly minMinutes: number;
  readonly maxMinutes: number;
}

export type WeatherTable = { readonly [K in WeatherKind]: WeatherOdds };

/**
 * What each kind of weather does. Kept small and legible on purpose: a few numbers and switches
 * the rest of the simulation reads, rather than weather logic spread through it.
 */
export interface WeatherEffects {
  /** Rain-fed crops grow this many times faster. */
  readonly cropGrowth: number;
  /** Walking steps take this many times longer. */
  readonly walkFactor: number;
  /** Campfires can be lit and keep burning. */
  readonly firesAllowed: boolean;
  /** Villagers without a user task head for shelter, and scripted outdoor work pauses. */
  readonly seekShelter: boolean;
  /** Scripted wandering looks only this far (fog). */
  readonly wanderRadius: number | null;
}

export const WEATHER_EFFECTS: { readonly [K in WeatherKind]: WeatherEffects } = {
  clear: { cropGrowth: 1, walkFactor: 1, firesAllowed: true, seekShelter: false, wanderRadius: null },
  cloudy: { cropGrowth: 1, walkFactor: 1, firesAllowed: true, seekShelter: false, wanderRadius: null },
  rain: { cropGrowth: 2, walkFactor: 1.1, firesAllowed: false, seekShelter: false, wanderRadius: null },
  storm: { cropGrowth: 1.5, walkFactor: 1.3, firesAllowed: false, seekShelter: true, wanderRadius: null },
  fog: { cropGrowth: 1, walkFactor: 1.2, firesAllowed: true, seekShelter: false, wanderRadius: 3 },
};

export const DEFAULT_WEATHER_TABLE: WeatherTable = {
  clear: { weight: 5, minMinutes: 6, maxMinutes: 18 },
  cloudy: { weight: 3, minMinutes: 4, maxMinutes: 10 },
  rain: { weight: 2, minMinutes: 3, maxMinutes: 8 },
  storm: { weight: 0.6, minMinutes: 2, maxMinutes: 4 },
  fog: { weight: 1, minMinutes: 3, maxMinutes: 6 },
};

export interface WeatherState {
  readonly kind: WeatherKind;
  readonly sinceMs: number;
  /** When this spell ends and the next kind is drawn. */
  readonly untilMs: number;
  /**
   * Set while the user holds the weather: the kind never changes by itself until the hold is
   * released. Left out of saves made before holding existed, which load as "not held".
   */
  readonly held?: WeatherKind;
}

/**
 * The sky over the village. Changes only through simulated time and the world's seeded generator
 * (or an explicit `set` or `hold`), so a replay sees the same weather at the same moments.
 */
export class WeatherSystem {
  private readonly table: WeatherTable;
  private readonly rng: SeededRandom;
  private current: WeatherState;

  constructor(table: WeatherTable, rng: SeededRandom, state: WeatherState) {
    this.table = table;
    this.rng = rng;
    this.current = cleanState(state);
  }

  /** The first spell for a new world: clear, for a drawn length. */
  static initial(table: WeatherTable, rng: SeededRandom): WeatherState {
    return { kind: 'clear', sinceMs: 0, untilMs: spell(table.clear, rng) };
  }

  get state(): WeatherState {
    return this.current;
  }

  get kind(): WeatherKind {
    return this.current.kind;
  }

  get effects(): WeatherEffects {
    return WEATHER_EFFECTS[this.current.kind];
  }

  /** The kind the user is holding, or null when the weather runs by itself. */
  get held(): WeatherKind | null {
    return this.current.held ?? null;
  }

  /** Moves to the next spell when this one is over. Returns the change, if any. Changes nothing while held. */
  update(now: number): { from: WeatherKind; to: WeatherKind } | null {
    if (this.current.held !== undefined) return null;
    if (now < this.current.untilMs) return null;
    const from = this.current.kind;
    const others = WEATHER_KINDS.filter((k) => k !== from);
    const to = this.rng.weighted(others, (k) => this.table[k].weight) ?? 'clear';
    this.current = { kind: to, sinceMs: now, untilMs: now + spell(this.table[to], this.rng) };
    return { from, to };
  }

  /** Forces a kind for a while (the user's debug control); the usual draw resumes after. Ends any hold. */
  set(kind: WeatherKind, now: number, durationMs: number): { from: WeatherKind; to: WeatherKind } {
    const from = this.current.kind;
    this.current = { kind, sinceMs: now, untilMs: now + Math.max(1000, durationMs) };
    return { from, to: kind };
  }

  /** Shows this kind and keeps it, however long it takes, until `release`. Returns the change (`from` equals `to` when nothing changed). */
  hold(kind: WeatherKind, now: number): { from: WeatherKind; to: WeatherKind } {
    const from = this.current.kind;
    // The spell's end is ignored while held, so it is left as it was.
    this.current = { kind, sinceMs: from === kind ? this.current.sinceMs : now, untilMs: this.current.untilMs, held: kind };
    return { from, to: kind };
  }

  /** Lets the weather change by itself again, from the kind it shows now, after a spell drawn for it. */
  release(now: number): void {
    if (this.current.held === undefined) return;
    const kind = this.current.kind;
    this.current = { kind, sinceMs: now, untilMs: now + spell(this.table[kind], this.rng) };
  }
}

/** A state as the system keeps it: a held kind that is not a weather is dropped, and a held one is the one shown. */
function cleanState(state: WeatherState): WeatherState {
  const { held, ...rest } = state;
  return isWeatherKind(held) ? { ...rest, kind: held, held } : rest;
}

function spell(odds: WeatherOdds, rng: SeededRandom): number {
  const minutes = odds.minMinutes + rng.next() * Math.max(0, odds.maxMinutes - odds.minMinutes);
  return Math.round(minutes * 60_000);
}

export function isWeatherKind(value: unknown): value is WeatherKind {
  return typeof value === 'string' && (WEATHER_KINDS as readonly string[]).includes(value);
}
