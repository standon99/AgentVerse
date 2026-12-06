import type { AutonomyState } from '../autonomy/autonomy-planner.js';
import type { CustomKindDefinition, PlaceableUsage } from '../building/placeables.js';
import { WILD_MEADOW, type WorldTheme } from '../generation/theme.js';
import type { Point } from '../core/geometry.js';
import type { VillagerState } from '../villagers/villager.js';
import type { NatureState } from '../world/nature.js';
import type { ProtectedZone } from '../world/protection.js';
import type { DayPhase } from '../world/sim-clock.js';
import type { FeatureView } from '../world/tile-grid.js';
import type { WeatherState } from '../world/weather.js';

export const SNAPSHOT_FORMAT = 'agent-village/sim-world';
export const SNAPSHOT_VERSION = 2;

/**
 * Everything needed to continue a world exactly, as plain JSON. Water and landmarks are not
 * stored: they are pure functions of the terrain and are recomputed on restore. Stock kind,
 * action and rule registries are code-supplied; custom kinds the user added are stored here as
 * data, so they come back with the world.
 *
 * Version 2 added footprints (`w`, `h`) and construction sites on features, the weather, custom
 * kinds and their usage. Version 1 snapshots are migrated on read.
 */
export interface WorldSnapshot {
  readonly format: typeof SNAPSHOT_FORMAT;
  readonly version: typeof SNAPSHOT_VERSION;
  readonly seed: number | string;
  readonly width: number;
  readonly height: number;
  readonly theme: WorldTheme;
  readonly clock: { readonly timeMs: number; readonly dayLengthMs: number; readonly startHour: number };
  readonly rngState: number;
  readonly ids: Readonly<Record<string, number>>;
  /** Ground kinds used, and per tile an index into that list. */
  readonly ground: { readonly palette: readonly string[]; readonly tiles: readonly number[] };
  readonly elevation: readonly number[];
  /** The map's change counter, which movement plans are stamped with. */
  readonly mapVersion: number;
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
}

/**
 * Checks a parsed JSON value is a snapshot this version can read, migrating older versions
 * forward. Version 1 worlds were saved before footprints, weather and custom kinds existed.
 */
export function readSnapshot(raw: unknown): WorldSnapshot {
  if (typeof raw !== 'object' || raw === null) throw new Error('A world snapshot must be a JSON object.');
  const candidate = raw as { format?: unknown; version?: unknown };
  if (candidate.format !== SNAPSHOT_FORMAT) throw new Error(`Not a world snapshot (format is ${String(candidate.format)}).`);
  if (candidate.version === 1) return migrateV1(raw as Record<string, unknown>);
  if (candidate.version !== SNAPSHOT_VERSION) {
    throw new Error(`World snapshot version ${String(candidate.version)} is not supported; this build reads versions 1 and ${SNAPSHOT_VERSION}.`);
  }
  return raw as WorldSnapshot;
}

/**
 * Version 1 to 2: every feature was one tile; there was no weather (start clear, for ten
 * minutes); no custom kinds; and themes lacked weather odds and starting seeds (taken from the
 * built-in theme). Villagers saved standing in shallow water, which v1 let them wade, are moved
 * to dry land by the world on its first tick.
 */
function migrateV1(v1: Record<string, unknown>): WorldSnapshot {
  const clock = v1['clock'] as { timeMs: number };
  const theme = v1['theme'] as Partial<WorldTheme>;
  const features = (v1['features'] as readonly Record<string, unknown>[]).map((f) => ({ ...f, w: 1, h: 1 }));
  return {
    ...(v1 as unknown as WorldSnapshot),
    version: SNAPSHOT_VERSION,
    theme: { ...WILD_MEADOW, ...theme, weather: theme.weather ?? WILD_MEADOW.weather, startingSeeds: theme.startingSeeds ?? 0 } as WorldTheme,
    features: features as unknown as FeatureView[],
    weather: { kind: 'clear', sinceMs: clock.timeMs, untilMs: clock.timeMs + 10 * 60_000 },
    customKinds: [],
    placeableUsage: {},
  };
}
