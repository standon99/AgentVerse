import { IdSource } from '../core/id-source.js';
import type { Point } from '../core/geometry.js';
import type { WorldTheme } from '../generation/theme.js';
import type { GameMode } from '../building/game-mode.js';
import { World } from '../world.js';
import { createDefaultKinds, footprintOf, type KindRegistries } from '../world/kinds.js';
import type { ClockConfig } from '../world/sim-clock.js';
import { TileGrid } from '../world/tile-grid.js';

/** Characters a sketch may use. Features stand on grass unless the ground character says otherwise. */
const FEATURES: Readonly<Record<string, string>> = {
  T: 'tree',
  t: 'young_tree',
  ',': 'sapling',
  '%': 'stump',
  o: 'rock',
  b: 'bush',
  '*': 'flowers',
  D: 'dam',
  S: 'spring',
  B: 'bridge',
  W: 'wall',
  G: 'gate',
  F: 'fence',
  // Multi-tile kinds: the letter marks the top-left tile; the rest of the footprint is taken too.
  h: 'hut',
  U: 'fountain',
  N: 'statue',
  Y: 'crop_ripe',
  v: 'crop_seedling',
};
const GROUND: Readonly<Record<string, string>> = { '.': 'grass', '^': 'stone', ':': 'sand', _: 'dirt', '#': 'road', '"': 'tilled_soil', Y: 'tilled_soil', v: 'tilled_soil' };

export interface SketchOptions {
  /** One string per row. See FEATURES and GROUND; any other character is grass. */
  readonly rows: readonly string[];
  /** Optional digit rows (0-9) of elevation; default 5 everywhere. */
  readonly elevation?: readonly string[];
  /** Villager id to position; the name is the id capitalised. */
  readonly villagers?: Readonly<Record<string, readonly [number, number]>>;
  readonly seed?: number | string;
  readonly kinds?: KindRegistries;
  readonly theme?: WorldTheme;
  readonly clock?: Partial<ClockConfig>;
  /** Autonomy is off by default in sketches, so tests control every intent. */
  readonly autonomy?: boolean;
  readonly mode?: GameMode;
}

/**
 * Builds a small world from a picture, for tests and tools:
 *
 *     sketchWorld({ rows: ['..T..', '.....'], villagers: { mia: [0, 1] } })
 */
export function sketchWorld(options: SketchOptions): World {
  const kinds = options.kinds ?? createDefaultKinds();
  const height = options.rows.length;
  const width = options.rows[0]?.length ?? 0;
  const grid = new TileGrid(width, height, 'grass');
  const ids = new IdSource();
  for (let y = 0; y < height; y++) {
    const row = options.rows[y] ?? '';
    for (let x = 0; x < width; x++) {
      const ch = row[x] ?? '.';
      grid.setElevation(x, y, Number(options.elevation?.[y]?.[x] ?? 5));
      const ground = GROUND[ch];
      if (ground !== undefined) grid.setGround(x, y, ground);
      const kind = FEATURES[ch];
      if (kind !== undefined) {
        const { w, h } = footprintOf(kinds.features.require(kind));
        grid.addFeature({ id: ids.next('f'), kind, x, y, w, h, usesLeft: kinds.features.require(kind).harvest?.uses ?? 0, placedBy: 'world', changeAtMs: null });
      }
    }
  }
  const villagers = Object.entries(options.villagers ?? {}).map(([id, [x, y]]) => ({ id, name: id.charAt(0).toUpperCase() + id.slice(1), at: { x, y } as Point }));
  return World.fromParts({
    seed: options.seed ?? 1,
    grid,
    ids,
    kinds,
    ...(options.theme !== undefined ? { theme: options.theme } : {}),
    villagers,
    ...(options.clock !== undefined ? { clock: options.clock } : {}),
    mode: options.mode ?? 'creative',
    autonomy: { enabled: options.autonomy ?? false },
  });
}

/** Steps the world in 100 ms ticks until `done` returns true or `maxMs` passes. Returns the time taken. */
export function runUntil(world: World, done: () => boolean, maxMs = 120_000): number {
  const start = world.timeMs;
  while (!done()) {
    if (world.timeMs - start >= maxMs) throw new Error(`Condition not met within ${maxMs} ms of simulated time.`);
    world.step(100);
  }
  return world.timeMs - start;
}
