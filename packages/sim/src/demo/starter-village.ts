import type { Point } from '../core/geometry.js';
import type { World } from '../world.js';
import { RESERVED_STOCK } from './clear-village.js';
import { StarterBuilder, type StarterPlacement, type StarterSkip } from './starter-builder.js';
import { buildFields } from './starter-fields.js';
import { buildHomes, buildWell, defaultHomes, finishYards, furnishHomes, linkYards, placeChickens } from './starter-homes.js';
import { animal, cargo, extraProps, prop, type StarterProps } from './starter-props.js';
import { buildKeep, buildLibrary, buildQuarters, buildWatchtower, furnishQuarters } from './starter-quarters.js';
import { buildStreets, furnishStreets, joinStreets, trimRoadStubs } from './starter-roads.js';
import { dressBuildingGaps } from './starter-spacing.js';
import type { Plot } from './starter-plots.js';
import { findStarterSite, offset } from './starter-site.js';
import { buildSquare, buildStatue, furnishSquare, settleSquare } from './starter-square.js';
import { buildDam, crossStream, decorateWater, type Crossing } from './starter-water.js';

export interface StarterVillageReport {
  readonly world: World;
  readonly square: Point | null;
  readonly placed: readonly StarterPlacement[];
  readonly skipped: readonly StarterSkip[];
}

/** Dams the stream and sows the fields; sows first instead when the dam would take the main field. */
function buildLand(builder: StarterBuilder, crossing: Crossing | undefined, farmer: Plot | undefined,
  props: StarterProps): { field: Point | undefined; lake: Point | undefined } {
  const damFirst = builder.fork();
  const lake = buildDam(damFirst, crossing);
  const field = buildFields(damFirst, crossing, farmer, props);
  let chosen = { trial: damFirst, field, lake };
  if (field === undefined && lake !== undefined) {
    const fieldsFirst = builder.fork();
    const laterField = buildFields(fieldsFirst, crossing, farmer, props);
    const laterLake = buildDam(fieldsFirst, crossing);
    if (laterField !== undefined) chosen = { trial: fieldsFirst, field: laterField, lake: laterLake };
  }
  builder.adopt(chosen.trial);
  builder.skipped.push(...chosen.trial.skipped);
  return { field: chosen.field, lake: chosen.lake };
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
    settleSquare(builder);
    buildStreets(builder);
    joinStreets(builder);
    const crossing = crossStream(builder);
    buildKeep(builder);
    const quarters = buildQuarters(builder);
    const households = buildHomes(builder, homes, crossing);
    const library = buildLibrary(builder);
    if (library) quarters.push(library);
    world = builder.world;
    buildWatchtower(builder, crossing);
    buildStatue(builder);
    const { field, lake } = buildLand(builder, crossing, households[1], props);
    world = builder.world;
    buildWell(builder, households[0]);
    linkYards(builder, households);
    builder.shadeClear();
    furnishSquare(builder, props);
    furnishQuarters(builder, quarters, props);
    furnishHomes(builder, households, props);
    if (crossing) cargo(builder, props, offset(crossing.far, 1, 1));
    trimRoadStubs(builder, source);
    furnishStreets(builder, quarters, crossing);
    decorateWater(builder, lake);
    for (const [x, y] of [[-7, -3], [6, -3], [8, 9], [-8, 9], [-2, 15]] as const) {
      const tree = prop(builder, 'tree', offset(square, x, y), 4);
      if (tree) {
        prop(builder, 'flowers', offset(tree, 1, 1));
        prop(builder, 'bush', offset(tree, 0, 1));
      }
    }
    dressBuildingGaps(builder);
    finishYards(builder, households);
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
