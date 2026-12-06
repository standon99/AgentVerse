import type { AutonomyState } from '../autonomy/autonomy-planner.js';
import type { WorldTheme } from '../generation/theme.js';
import type { Point } from '../core/geometry.js';
import type { VillagerState } from '../villagers/villager.js';
import type { NatureState } from '../world/nature.js';
import type { ProtectedZone } from '../world/protection.js';
import type { DayPhase } from '../world/sim-clock.js';
import type { FeatureView } from '../world/tile-grid.js';

export const SNAPSHOT_FORMAT = 'agent-village/sim-world';
export const SNAPSHOT_VERSION = 1;

/**
 * Everything needed to continue a world exactly, as plain JSON. Water and landmarks are not
 * stored: they are pure functions of the terrain and are recomputed on restore. Kind, action and
 * rule registries are code-supplied and must match on restore; the snapshot stores only ids.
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
}

/**
 * Checks a parsed JSON value is a snapshot this version can read. The place to add migrations
 * when the format changes: read the old version, return the current one.
 */
export function readSnapshot(raw: unknown): WorldSnapshot {
  if (typeof raw !== 'object' || raw === null) throw new Error('A world snapshot must be a JSON object.');
  const candidate = raw as { format?: unknown; version?: unknown };
  if (candidate.format !== SNAPSHOT_FORMAT) throw new Error(`Not a world snapshot (format is ${String(candidate.format)}).`);
  if (candidate.version !== SNAPSHOT_VERSION) {
    throw new Error(`World snapshot version ${String(candidate.version)} is not supported; this build reads version ${SNAPSHOT_VERSION}.`);
  }
  return raw as WorldSnapshot;
}
