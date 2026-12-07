import type { Point } from '../core/geometry.js';
import type { World } from '../world.js';
import { RESERVED_STOCK } from './clear-village.js';
import { StarterBuilder, type StarterPlacement, type StarterSkip } from './starter-builder.js';
import { buildFields } from './starter-fields.js';
import { buildHomes, defaultHomes, furnishHomes, linkYards, placeChickens } from './starter-homes.js';
import { animal, cargo, extraProps, prop, type StarterProps } from './starter-props.js';
import { buildLandmarks, buildQuarters, furnishQuarters } from './starter-quarters.js';
import { buildStreets, furnishStreets, joinStreets } from './starter-roads.js';
import { findStarterSite, offset } from './starter-site.js';
import { buildSquare, furnishSquare, settleSquare } from './starter-square.js';
import { buildDam, crossStream, decorateWater } from './starter-water.js';

export interface StarterVillageReport {
  readonly world: World;
  readonly square: Point | null;
  readonly placed: readonly StarterPlacement[];
  readonly skipped: readonly StarterSkip[];
}

/** Plans and finishes a village on a copy of the supplied map. */
export function buildStarterVillage(source: World, homes: readonly string[] = defaultHomes,
  decorations: Partial<StarterProps> = extraProps): StarterVillageReport {
  let world = source.fork();
  const square = findStarterSite(world);
  if (square === undefined) {
    return { world, square: null, placed: [], skipped: [{ id: 'square', reason: 'no dry site fits the square, hall and three exits' }] };
  }
  const builder = new StarterBuilder(world, square);
  const props = { ...extraProps, ...decorations };
  const mode = world.mode;
  world.setMode('creative');
  try {
    buildSquare(builder);
    buildStreets(builder);
    joinStreets(builder);
    const crossing = crossStream(builder);
    const quarters = buildQuarters(builder);
    const households = buildHomes(builder, homes, crossing);
    world = builder.world;
    buildLandmarks(builder, crossing);
    const lake = buildDam(builder, crossing);
    const field = buildFields(builder, crossing, households[1], props);
    linkYards(builder, households);
    builder.shadeClear();
    furnishSquare(builder, props);
    furnishQuarters(builder, quarters, props);
    furnishHomes(builder, households, props);
    if (crossing) cargo(builder, props, offset(crossing.far, 1, 1));
    furnishStreets(builder);
    decorateWater(builder, lake);
    for (const [x, y] of [[-7, -3], [6, -3], [8, 9], [-8, 9], [-2, 15]] as const) {
      const tree = prop(builder, 'tree', offset(square, x, y), 4);
      if (tree) {
        prop(builder, 'flowers', offset(tree, 1, 1));
        prop(builder, 'bush', offset(tree, 0, 1));
      }
    }
    placeChickens(builder, households, field);
    animal(builder, 'dog', offset(square, 4, 3));
    settleSquare(builder);
    for (const definition of world.placeables.all()) {
      if (definition.custom && !homes.includes(definition.id) && !Object.values(props).includes(definition.id)) {
        builder.skip(definition.id, 'no designated plot for this custom placeable');
      }
    }
  } finally {
    world.setMode(mode);
  }
  const snapshot = world.snapshot();
  const reserved = snapshot.stock[RESERVED_STOCK];
  const store = world.storehouses()[0];
  const finished = reserved === undefined || store === undefined ? world : world.fork({
    ...snapshot, stock: { [store.id]: reserved },
  });
  return { world: finished, square, placed: builder.placed, skipped: builder.skipped };
}
