import type { KindRegistries } from '../world/kinds.js';
import { DEFAULT_WEATHER_TABLE, type WeatherTable } from '../world/weather.js';

/**
 * Plain data that steers world generation, landmark names and the director's guidance. Every
 * kind it names is an id in the kind registries, so a "medieval village" or "city" theme is a
 * new object (plus any new kinds it registers), not new code.
 */
export interface WorldTheme {
  readonly id: string;
  readonly name: string;
  /** One or two sentences for the director: the overarching prompt for this world. */
  readonly guidance: string;
  readonly terrain: {
    /** Number of distinct elevation steps. More steps mean fewer flat areas, so streams wander less. */
    readonly elevationLevels: number;
    /** Size of the biggest hills, in tiles. */
    readonly hillScale: number;
    /** 0 to 1: how strongly the land tilts one way, which gives streams a long run across the map. */
    readonly tilt: number;
  };
  readonly ground: {
    /** Ground on the highest land (fraction of the elevation range above `highAbove`). */
    readonly high: string;
    readonly highAbove: number;
    readonly base: string;
    /** Patches of this ground are scattered by noise, covering about `patchCover` of the land. */
    readonly patch: string;
    readonly patchCover: number;
    /** Ground along the banks of water. */
    readonly shore: string;
  };
  readonly water: {
    readonly springs: number;
    /** Probability of scooping a pond basin somewhere along each stream. */
    readonly pondChance: number;
  };
  readonly forest: {
    /** Fraction of the land the forest noise covers. */
    readonly cover: number;
    /** Probability of a tree on a tile inside forest cover. */
    readonly density: number;
    /** Probability of a lone tree elsewhere. */
    readonly loneTrees: number;
    /** Feature kind per growth stage, with the share of each at generation. */
    readonly stages: readonly { readonly kind: string; readonly share: number }[];
    /** Natural reseeding stops once the tree count passes this multiple of the starting count. */
    readonly maxGrowth: number;
  };
  readonly rocks: {
    readonly kind: string;
    /** Probability on high ground, and elsewhere. */
    readonly onHigh: number;
    readonly elsewhere: number;
    /**
     * How long, in simulated ms, the pebbles a gathered-out rock leaves take to settle into a rock
     * again. The world never lets the rock count pass what it was generated with.
     */
    readonly regrowAfterMs: number;
  };
  /** Small features sprinkled over open ground. */
  readonly scatter: readonly { readonly kind: string; readonly chance: number }[];
  readonly clearings: { readonly count: number; readonly radius: number };
  readonly springKind: string;
  /** Landmark label per detector kind, e.g. { forest: 'grove' }. */
  readonly landmarkLabels: Readonly<Record<string, string>>;
  readonly villagerNames: readonly string[];
  /** How often each kind of weather comes and how long it lasts. */
  readonly weather: WeatherTable;
  /** Seeds each villager starts with, so farming can begin. */
  readonly startingSeeds: number;
}

export const WILD_MEADOW: WorldTheme = {
  id: 'wild_meadow',
  name: 'wild meadow',
  guidance:
    'An untamed meadow of woods, rocks and running water. Villagers live lightly: they gather what they need, replant what they cut and leave the streams mostly wild.',
  terrain: { elevationLevels: 28, hillScale: 22, tilt: 0.55 },
  ground: { high: 'stone', highAbove: 0.82, base: 'grass', patch: 'meadow', patchCover: 0.3, shore: 'sand' },
  water: { springs: 1, pondChance: 0.85 },
  forest: {
    cover: 0.32,
    density: 0.72,
    loneTrees: 0.015,
    stages: [
      { kind: 'tree', share: 0.7 },
      { kind: 'young_tree', share: 0.2 },
      { kind: 'sapling', share: 0.1 },
    ],
    maxGrowth: 1.35,
  },
  rocks: { kind: 'rock', onHigh: 0.18, elsewhere: 0.008, regrowAfterMs: 40 * 60_000 },
  scatter: [
    { kind: 'flowers', chance: 0.04 },
    { kind: 'bush', chance: 0.02 },
  ],
  clearings: { count: 3, radius: 4 },
  springKind: 'spring',
  landmarkLabels: {},
  villagerNames: [
    'Mia', 'Otto', 'Lena', 'Bram', 'Ivy', 'Finn', 'Rosa', 'Theo', 'Nell', 'Hugo',
    'Ada', 'Jonas', 'Wren', 'Pip', 'Clara', 'Emil', 'Tess', 'Ravi', 'Juno', 'Kai',
    'Saga', 'Ezra', 'Lotte', 'Milo', 'Nora', 'Oskar', 'Pia', 'Quinn', 'Ruth', 'Sami',
  ],
  weather: DEFAULT_WEATHER_TABLE,
  startingSeeds: 3,
};

export const BUILT_IN_THEMES: readonly WorldTheme[] = [WILD_MEADOW];

/**
 * Lets the theme steer kinds whose timing is theme data: the delay before pebbles become the
 * theme's rock again. Safe to call again; kinds the registry lacks are left alone.
 */
export function applyThemeToKinds(theme: WorldTheme, kinds: KindRegistries): void {
  const pebbles = kinds.features.get('pebbles');
  if (pebbles === undefined || !kinds.features.has(theme.rocks.kind)) return;
  const afterMs = theme.rocks.regrowAfterMs;
  if (pebbles.transition?.afterMs === afterMs && pebbles.transition.into[0]?.kind === theme.rocks.kind) return;
  kinds.features.replace({ ...pebbles, transition: { afterMs, jitterMs: 0, into: [{ kind: theme.rocks.kind, weight: 1 }], growth: true } });
}
