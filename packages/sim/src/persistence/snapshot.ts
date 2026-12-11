import type { AnimalState } from '../animals/animal.js';
import type { AutonomyState } from '../autonomy/autonomy-planner.js';
import type { StockLedger } from '../building/stockpile.js';
import type { CustomKindDefinition, PlaceableUsage } from '../building/placeables.js';
import type { GameMode } from '../building/game-mode.js';
import { WILD_MEADOW, type WorldTheme } from '../generation/theme.js';
import type { Point } from '../core/geometry.js';
import type { VillagerState } from '../villagers/villager.js';
import type { NatureState } from '../world/nature.js';
import type { ProtectedZone } from '../world/protection.js';
import type { ClockState, DayPhase } from '../world/sim-clock.js';
import type { FeatureView } from '../world/tile-grid.js';
import type { WeatherState } from '../world/weather.js';

export const SNAPSHOT_FORMAT = 'agent-village/sim-world';
export const SNAPSHOT_VERSION = 3;

/**
 * Everything needed to continue a world exactly, as plain JSON. Water and landmarks are not
 * stored: they are pure functions of the terrain and are recomputed on restore. Stock kind,
 * action and rule registries are code-supplied; custom kinds the user added are stored here as
 * data, so they come back with the world.
 *
 * Version 2 added footprints (`w`, `h`) and construction sites on features, the weather, custom
 * kinds and their usage. Version 3 added animals, storehouse contents, the rock count the world
 * was made with (rocks grow back only up to it), a regrowth delay in the theme's rocks, and the
 * storehouse stop on a builder's task. Older snapshots are migrated forward on read.
 */
export interface WorldSnapshot {
  readonly format: typeof SNAPSHOT_FORMAT;
  readonly version: typeof SNAPSHOT_VERSION;
  readonly seed: number | string;
  readonly width: number;
  readonly height: number;
  readonly theme: WorldTheme;
  readonly clock: ClockState & { readonly timeMs: number; readonly dayLengthMs: number; readonly startHour: number };
  readonly rngState: number;
  readonly ids: Readonly<Record<string, number>>;
  /** Ground kinds used, and per tile an index into that list. */
  readonly ground: { readonly palette: readonly string[]; readonly tiles: readonly number[] };
  readonly elevation: readonly number[];
  /** The map's change counter, which movement plans are stamped with. */
  readonly mapVersion: number;
  /** Original drainage boundary, recorded when land was added to an older town. */
  readonly expandedFrom?: { readonly width: number; readonly height: number };
  /** Indices of tiles the user shaped. */
  readonly userTiles: readonly number[];
  readonly features: readonly FeatureView[];
  readonly zones: readonly ProtectedZone[];
  readonly villagers: readonly VillagerState[];
  readonly start: Point;
  readonly treeTarget: number;
  readonly nature: NatureState;
  readonly autonomy: AutonomyState;
  readonly notes: readonly string[];
  readonly lastPhase: DayPhase;
  readonly weather: WeatherState;
  readonly customKinds: readonly CustomKindDefinition[];
  readonly placeableUsage: Readonly<Record<string, PlaceableUsage>>;
  /** Rocks at generation; pebbles settle back into rocks only while there are fewer than this. */
  readonly rockTarget: number;
  readonly animals: readonly AnimalState[];
  /** What each storehouse holds, by feature id. */
  readonly stock: StockLedger;
  /** Survival or creative. Missing in worlds saved before modes existed; those load as creative. */
  readonly mode?: GameMode;
}

/** The shape version 2 wrote: everything but what version 3 added. */
type SnapshotV2 = Omit<WorldSnapshot, 'version' | 'rockTarget' | 'animals' | 'stock' | 'mode'> & { readonly version: 2 };

/**
 * Checks a parsed JSON value is a snapshot this version can read, migrating older versions
 * forward one step at a time (1 to 2, then 2 to 3).
 */
export function readSnapshot(raw: unknown): WorldSnapshot {
  if (typeof raw !== 'object' || raw === null) throw new Error('A world snapshot must be a JSON object.');
  const candidate = raw as { format?: unknown; version?: unknown };
  if (candidate.format !== SNAPSHOT_FORMAT) throw new Error(`Not a world snapshot (format is ${String(candidate.format)}).`);
  if (candidate.version === 1) return migrateV2(migrateV1(raw as Record<string, unknown>));
  if (candidate.version === 2) return migrateV2(raw as SnapshotV2);
  if (candidate.version !== SNAPSHOT_VERSION) {
    throw new Error(`World snapshot version ${String(candidate.version)} is not supported; this build reads versions 1 to ${SNAPSHOT_VERSION}.`);
  }
  return raw as WorldSnapshot;
}

/**
 * Version 2 to 3: no animals and nothing in storage. The rock count the world was made with is
 * not known, so it is what stands now (rocks, plus pebbles that will become rocks again), which
 * is the most the world is likely to have had. Rocks that pebbles had already worn away are not
 * counted, so an old world may regrow fewer than it began with, never more. The theme gains the
 * regrowth delay. Tasks need nothing: the storehouse stop is optional.
 */
function migrateV2(v2: SnapshotV2): WorldSnapshot {
  const rocks = v2.features.filter((f) => f.kind === 'rock' || f.kind === 'pebbles').length;
  const known = v2.theme.rocks as Partial<WorldTheme['rocks']>;
  return {
    ...v2,
    version: SNAPSHOT_VERSION,
    theme: { ...v2.theme, rocks: { ...v2.theme.rocks, regrowAfterMs: known.regrowAfterMs ?? WILD_MEADOW.rocks.regrowAfterMs } },
    rockTarget: rocks,
    animals: [],
    stock: {},
  };
}

/**
 * Version 1 to 2: every feature was one tile; there was no weather (start clear, for ten
 * minutes); no custom kinds; and themes lacked weather odds (taken from the
 * built-in theme). Villagers saved standing in shallow water, which v1 let them wade, are moved
 * to dry land by the world on its first tick.
 */
function migrateV1(v1: Record<string, unknown>): SnapshotV2 {
  const clock = v1['clock'] as { timeMs: number };
  const theme = v1['theme'] as Partial<WorldTheme>;
  const features = (v1['features'] as readonly Record<string, unknown>[]).map((f) => ({ ...f, w: 1, h: 1 }));
  return {
    ...(v1 as unknown as SnapshotV2),
    version: 2,
    theme: { ...WILD_MEADOW, ...theme, weather: theme.weather ?? WILD_MEADOW.weather } as WorldTheme,
    features: features as unknown as FeatureView[],
    weather: { kind: 'clear', sinceMs: clock.timeMs, untilMs: clock.timeMs + 10 * 60_000 },
    customKinds: [],
    placeableUsage: {},
  };
}
