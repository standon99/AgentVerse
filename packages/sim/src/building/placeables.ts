import { isMaterial } from './game-mode.js';
import type { SitingRequirement, SitingRule } from './siting.js';
import { Registry } from '../core/registry.js';
import type { FeatureKind, KindRegistries } from '../world/kinds.js';
import type { SpeciesDefinition } from '../animals/species.js';

export type PlaceableCategory = 'infrastructure' | 'farming' | 'housing' | 'decoration' | 'animals';
export const PLACEABLE_CATEGORIES: readonly PlaceableCategory[] = ['infrastructure', 'farming', 'housing', 'decoration', 'animals'];

/**
 * Where a thing may go. The world works out exact tiles from the shape, so a model only picks a
 * kind and roughly where.
 */
export type PlacementShape =
  /** Across or on water: a bridge spans the narrowest crossing. A dam is a line, not this. */
  | 'on_water'
  /** One footprint on free, dry, open ground. */
  | 'free_ground'
  /** A route of tiles between two places. */
  | 'line'
  /** A rectangle of ground (a farm plot). */
  | 'rectangle'
  /** A ring around a place or rectangle. */
  | 'perimeter';

/** How a request may say where. */
export type PlacementForm = 'near' | 'at' | 'from_to' | 'around';

/**
 * Something that can be placed in the world, as data. Most become construction sites that
 * villagers supply and build; `instant` ones appear at once.
 */
export interface PlaceableDefinition {
  readonly id: string;
  readonly title: string;
  /** One line for the orchestrator: what it is and what it is good for. */
  readonly description: string;
  readonly category: PlaceableCategory;
  /** What a finished piece is: a feature kind, a kind of ground, or an animal of a species. */
  readonly becomes: { readonly feature: string } | { readonly ground: string } | { readonly animal: string };
  /** Size of one piece. For a rectangle, the default size of the whole plot. */
  readonly footprint: { readonly w: number; readonly h: number };
  readonly shapes: readonly PlacementShape[];
  readonly forms: readonly PlacementForm[];
  /** Materials per piece (per tile of a line or ring, per building, per plot). */
  readonly cost: Readonly<Record<string, number>>;
  /** Work per piece, in simulated ms, once the materials are there. */
  readonly workMs: number;
  /** Appears at once with no villager work (custom decorations). */
  readonly instant: boolean;
  /** Set for kinds the user or their agents registered at run time. */
  readonly custom: boolean;
  /**
   * May stand on farmland. A crop on that one tile is cleared and this piece stands in its place;
   * the ground stays tilled. Another piece opts in by setting this, and only this.
   */
  readonly standsOnField?: boolean;
  readonly siting: readonly SitingRequirement[];
}

const S = 1000;

const frontClear: SitingRequirement = {
  rule: { type: 'front_clear' }, strength: 'constraint', weight: 1, say: 'needs clear ground in front of its door',
};

function recommend(rule: SitingRule, weight: number, say: string): SitingRequirement {
  return { rule, strength: 'recommendation', weight, say };
}

const besideRoad = (within: number, weight: number, say: string): SitingRequirement => recommend({ type: 'beside_road', within }, weight, say);
const houses = ['hut', 'townhouse', 'cottage', 'house', 'courtyard_house'];
const squareRoad = besideRoad(3, 4, 'suits a square by the road');
const vehicleRoad = besideRoad(1, 7, 'belongs on or beside a road');

/**
 * A building is drawn taller than its footprint and covers `rise` rows behind it (from the height
 * of its picture: three tiles for a hut, five for the town hall). It must not cover a road, another
 * building or a monument (a fountain, a statue), and it counts as beside a road when its roof ends
 * just below one, so the south side of a street works too.
 */
const backClear = (rise: number): SitingRequirement => ({ ...recommend({ type: 'back_clear', rows: rise }, 10, 'should not stand where it hides a road, a building or a monument behind it'), quiet: true });
/** Nothing stands across the steps of a building people go into: the row just south of it is left free. */
const offDoorstep: SitingRequirement = { ...recommend({ type: 'off_doorstep' }, 9, "should not stand on a building's doorstep"), quiet: true };
/** Adds the doorstep recommendation to a piece's own requirements (none for a piece with no other). */
const withDoorstep = (requirements: readonly SitingRequirement[] = []): readonly SitingRequirement[] => [...requirements, offDoorstep];
/** Every building and prop: not roads, bridges, walls, fences, gates, farm plots or animals, which belong on or round things. */
const standingPieces: readonly string[] = [
  'cottage', 'house', 'courtyard_house',
  'hut', 'townhouse', 'town_hall', 'tavern', 'shop', 'workshop', 'storehouse', 'watchtower', 'stone_keep', 'quarry', 'mine',
  'signpost', 'lamp_post', 'bench', 'campfire', 'well', 'fountain', 'statue', 'hay_bale', 'cart', 'wagon', 'market_stall',
  'barrel', 'crate', 'sacks', 'woodpile', 'flower_planter', 'scarecrow',
];
/** The same from the building's side: it is not put where something already stands on what would be its doorstep. */
const doorstepFree: SitingRequirement = { ...recommend({ type: 'doorstep_free' }, 3, 'should keep its doorstep clear'), quiet: true };
/** Most roofs cover two to four rows, so a building this close in front would hide the one behind. */
const notHidden: SitingRequirement = { ...recommend({ type: 'not_hidden', rows: 3 }, 8, 'should not stand where a building in front hides it'), quiet: true };
const building = (rise: number, weight: number, say: string): SitingRequirement[] => [frontClear, recommend({ type: 'beside_road', within: 2, rise }, weight, say), backClear(rise), notHidden, doorstepFree];
const home = (rise: number): SitingRequirement[] => building(rise, 6, 'is better beside a road');
const onStreet = (rise: number): SitingRequirement[] => building(rise, 8, 'should stand on a road');

const entrances = [...houses, 'town_hall', 'tavern', 'shop', 'workshop', 'storehouse', 'watchtower', 'stone_keep'];
const byBuildingOrStall = recommend({ type: 'near_feature', kinds: [...entrances, 'quarry', 'well', 'market_stall'], within: 2 }, 6, 'belongs by a building or a stall');

const ownSiting: Readonly<Record<string, readonly SitingRequirement[]>> = {
  hut: home(3),
  cottage: home(2),
  house: home(5),
  courtyard_house: home(3),
  townhouse: home(4),
  town_hall: onStreet(5),
  tavern: onStreet(4),
  shop: onStreet(2),
  workshop: onStreet(3),
  storehouse: onStreet(2),
  // A civic building like the town hall; its doorstep rule is included here because it is not in `standingPieces`.
  library: withDoorstep([...building(2, 8, 'is better near a road'), recommend({ type: 'near_feature', kinds: ['town_hall', 'fountain', 'well', 'statue'], within: 10 }, 5, 'belongs near the square or the town hall')]),
  watchtower: [frontClear, backClear(5), notHidden, doorstepFree, recommend({ type: 'near_feature', kinds: ['bridge', 'wall', 'gate'], within: 6 }, 4, 'is best by a bridge, a wall or a gate')],
  stone_keep: [frontClear, backClear(4), notHidden, doorstepFree, recommend({ type: 'away_from_feature', kinds: houses, atLeast: 4 }, 3, 'wants some room from the houses')],
  quarry: [recommend({ type: 'near_feature', kinds: ['rock'], within: 6 }, 5, 'belongs near rock')],
  // A hole in the ground: no door and nothing rising, so only the rule against being hidden.
  mine: [notHidden],
  signpost: [
    recommend({ type: 'at_junction', within: 1 }, 9, 'belongs at a junction or the end of a road'),
    recommend({ type: 'away_from_feature', kinds: ['signpost'], atLeast: 6 }, 9, 'should not stand by another signpost'),
  ],
  lamp_post: [besideRoad(1, 7, 'belongs beside a road'), recommend({ type: 'away_from_feature', kinds: ['lamp_post'], atLeast: 3 }, 3, 'should not crowd another lamp')],
  campfire: [
    { ...recommend({ type: 'near_ground', grounds: ['grass', 'meadow', 'dirt', 'sand', 'stone'], within: 0 }, 4, 'belongs on open ground'), quiet: true },
    { ...recommend({ type: 'away_from_feature', kinds: [...entrances, 'market_stall', 'tree', 'young_tree', 'sapling', 'crop_seedling', 'crop_growing', 'crop_ripe'], atLeast: 2 }, 6, 'should have a tile of clearance from buildings, trees and crops'), quiet: true },
  ],
  bench: [besideRoad(1, 4, 'is better beside a road or a square')],
  well: [recommend({ type: 'near_feature', kinds: houses, within: 6 }, 5, 'should be near the houses it serves')],
  fountain: [squareRoad],
  statue: [squareRoad],
  hay_bale: [recommend({ type: 'near_ground', grounds: ['tilled_soil'], within: 4 }, 6, 'belongs by a field')],
  barrel: [byBuildingOrStall],
  crate: [byBuildingOrStall],
  sacks: [byBuildingOrStall],
  woodpile: [recommend({ type: 'near_feature', kinds: [...houses, 'workshop'], within: 2 }, 6, 'belongs by a home or a workshop')],
  flower_planter: [{
    ...besideRoad(1, 6, 'is better beside a road, a square or a door'),
    alternative: { type: 'near_feature', kinds: [...entrances, 'fountain'], within: 1 },
  }],
  scarecrow: [recommend({ type: 'near_ground', grounds: ['tilled_soil'], within: 1 }, 8, 'belongs in or beside a field')],
  cart: [vehicleRoad],
  wagon: [vehicleRoad],
  market_stall: [besideRoad(2, 8, 'should stand on a road'), recommend({ type: 'away_from_feature', kinds: ['market_stall'], atLeast: 2 }, 2, 'wants a little room from the next stall')],
  farm_plot: [recommend({ type: 'near_water', within: 8 }, 3, 'grows better near water'), recommend({ type: 'away_from_road', atLeast: 3 }, 5, 'needs room from the road for a fence round it')],
};

const stockSiting: Readonly<Record<string, readonly SitingRequirement[]>> = {
  ...ownSiting,
  ...Object.fromEntries(standingPieces.map((id) => [id, withDoorstep(ownSiting[id])])),
};

const stockPlaceables: readonly Omit<PlaceableDefinition, 'siting'>[] = [
  {
    id: 'bridge',
    title: 'Bridge',
    description: 'Crosses water at the narrowest point near the place (5 tiles at most). Water still flows under it.',
    category: 'infrastructure',
    becomes: { feature: 'bridge' },
    footprint: { w: 1, h: 1 },
    shapes: ['on_water'],
    forms: ['near', 'at'],
    cost: { wood: 2 },
    workMs: 8 * S,
    instant: false,
    custom: false,
  },
  {
    id: 'road',
    title: 'Road',
    description: 'Twice as fast to walk; gets bridges where it crosses water.',
    category: 'infrastructure',
    becomes: { ground: 'road' },
    footprint: { w: 1, h: 1 },
    shapes: ['line'],
    forms: ['from_to', 'at'],
    cost: {},
    workMs: 3 * S,
    instant: false,
    custom: false,
  },
  {
    id: 'wall',
    title: 'Stone wall',
    description: 'Blocks walking; gates are added so nobody is shut in.',
    category: 'infrastructure',
    becomes: { feature: 'wall' },
    footprint: { w: 1, h: 1 },
    shapes: ['line', 'perimeter'],
    forms: ['from_to', 'around'],
    cost: { stone: 1 },
    workMs: 5 * S,
    instant: false,
    custom: false,
  },
  {
    id: 'fence',
    title: 'Fence',
    description: 'Like a wall but wooden; good around farms.',
    category: 'farming',
    becomes: { feature: 'fence' },
    footprint: { w: 1, h: 1 },
    shapes: ['line', 'perimeter'],
    forms: ['from_to', 'around'],
    cost: { wood: 1 },
    workMs: 3 * S,
    instant: false,
    custom: false,
  },
  {
    id: 'gate',
    title: 'Gate',
    description: 'A way through a wall or fence.',
    category: 'infrastructure',
    becomes: { feature: 'gate' },
    footprint: { w: 1, h: 1 },
    shapes: ['free_ground'],
    forms: ['near', 'at'],
    cost: { wood: 2 },
    workMs: 6 * S,
    instant: false,
    custom: false,
  },
  {
    id: 'farm_plot',
    title: 'Farm plot',
    description: 'Tilled soil; villagers sow and harvest crops there as a pastime.',
    category: 'farming',
    becomes: { ground: 'tilled_soil' },
    footprint: { w: 4, h: 3 },
    shapes: ['rectangle'],
    forms: ['near', 'at'],
    cost: {},
    workMs: 20 * S,
    instant: false,
    custom: false,
  },
  housing('hut', 'Hut', 'A home; shelter in storms.', { w: 2, h: 2 }, { wood: 6, stone: 2 }, 40),
  housing('cottage', 'Cottage', 'A thatched family home with flower boxes.', { w: 3, h: 2 }, { wood: 9, stone: 5 }, 65),
  housing('house', 'House', 'A two-storey home with a timber upper floor.', { w: 3, h: 2 }, { wood: 12, stone: 7 }, 85),
  housing('courtyard_house', 'Courtyard house', 'A flat-roofed home around a paved courtyard.', { w: 4, h: 3 }, { wood: 14, stone: 15 }, 110),
  housing('storehouse', 'Storehouse', 'A store; shelter in storms.', { w: 3, h: 2 }, { wood: 8, stone: 4 }, 60),
  housing('town_hall', 'Town hall', 'The civic heart of a village; a large building, shelter in storms.', { w: 4, h: 3 }, { wood: 14, stone: 8 }, 90),
  { ...housing('quarry', 'Quarry', 'A working quarry: villagers cut stone from it without end, 12 seconds a load.', { w: 2, h: 2 }, { wood: 6 }, 60), category: 'infrastructure' },
  { ...housing('mine', 'Mine', 'A hole dug into any dry ground: villagers dig stone from it without end, 10 seconds a load. Costs only wood.', { w: 2, h: 2 }, { wood: 8 }, 45), category: 'infrastructure' },
  { ...housing('well', 'Well', 'The heart of a village square.', { w: 1, h: 1 }, { stone: 4 }, 25), category: 'infrastructure' },
  { ...housing('market_stall', 'Market stall', 'For a village square.', { w: 2, h: 1 }, { wood: 4 }, 20), category: 'decoration' },
  { ...housing('lamp_post', 'Lamp post', 'Lights a road or square.', { w: 1, h: 1 }, { wood: 1, stone: 1 }, 8), category: 'decoration' },
  housing('shop', 'Shop', 'A shop for a village street; shelter in storms.', { w: 3, h: 2 }, { wood: 8, stone: 4 }, 60),
  housing('tavern', 'Tavern', 'Where villagers gather of an evening; shelter in storms.', { w: 3, h: 3 }, { wood: 12, stone: 6 }, 90),
  housing('townhouse', 'Townhouse', 'A tall home for a crowded street; shelter in storms.', { w: 2, h: 2 }, { wood: 8, stone: 4 }, 60),
  housing('workshop', 'Workshop', 'A busy workshop for craftsmen; shelter in storms.', { w: 3, h: 2 }, { wood: 8, stone: 6 }, 60),
  housing('library', 'Library', 'Where the village keeps what its villagers have learned. Villagers who share library facts read and write them here.', { w: 3, h: 2 }, { wood: 10, stone: 6 }, 75),
  { ...housing('watchtower', 'Watchtower', 'A stone lookout over the village; shelter in storms.', { w: 2, h: 2 }, { wood: 4, stone: 10 }, 80), category: 'infrastructure' },
  housing('stone_keep', 'Stone keep', 'A great fortified hall, slow to build and heavy on stone; shelter in storms.', { w: 4, h: 4 }, { wood: 10, stone: 30 }, 240),
  decoration('fountain', 'Fountain', 'A stone fountain for a square.', { w: 2, h: 2 }, { stone: 8 }, 40),
  decoration('statue', 'Statue', 'A statue for a square or a crossing.', { w: 1, h: 1 }, { stone: 4 }, 30),
  decoration('bench', 'Bench', 'A bench to sit on.', { w: 2, h: 1 }, { wood: 2 }, 8),
  decoration('campfire', 'Campfire', 'A ring of stones with a fire in it. Villagers gather round it in the evening.', { w: 1, h: 1 }, { wood: 2, stone: 1 }, 8),
  decoration('signpost', 'Signpost', 'Points the way; walkers pass over it.', { w: 1, h: 1 }, { wood: 1 }, 5),
  { ...decoration('hay_bale', 'Hay bale', 'A hay bale for a farm; appears at once.', { w: 1, h: 1 }, {}, 0), category: 'farming', instant: true },
  decoration('barrel', 'Barrel', 'An oak barrel with iron hoops.', { w: 1, h: 1 }, { wood: 2 }, 6),
  decoration('crate', 'Crate', 'Two stacked wooden crates.', { w: 1, h: 1 }, { wood: 3 }, 8),
  { ...decoration('sacks', 'Grain sack pile', 'Three tied sacks of grain.', { w: 1, h: 1 }, { wood: 1 }, 5), category: 'farming' },
  decoration('woodpile', 'Woodpile', 'Split logs stacked between stakes.', { w: 1, h: 1 }, { wood: 3 }, 8),
  decoration('flower_planter', 'Flower planter', 'A wooden tub full of flowers.', { w: 1, h: 1 }, { wood: 2 }, 6),
  { ...decoration('scarecrow', 'Scarecrow', 'A straw scarecrow for a field.', { w: 1, h: 1 }, { wood: 2 }, 8), category: 'farming', standsOnField: true },
  decoration('cart', 'Cart', 'A hand cart villagers use to haul up to 12 wood or stone to a storehouse.', { w: 2, h: 1 }, { wood: 4 }, 20),
  decoration('wagon', 'Wagon', 'A farm wagon.', { w: 2, h: 1 }, { wood: 6 }, 30),
  { ...decoration('rowboat', 'Rowboat', 'A rowboat afloat on a pond or stream; on water only.', { w: 2, h: 1 }, { wood: 4 }, 25), shapes: ['on_water'] },
  {
    id: 'dam',
    title: 'Stone dam',
    description: 'A stone dam across a valley, two levels above the bed. Water rises behind it and leaves over a spillway; the top can be walked.',
    category: 'infrastructure',
    becomes: { feature: 'dam' },
    footprint: { w: 1, h: 1 },
    shapes: ['line'],
    forms: ['from_to', 'at'],
    cost: { stone: 2, wood: 1 },
    workMs: 12 * S,
    instant: false,
    custom: false,
  },
  {
    id: 'great_dam',
    title: 'Great dam',
    description: 'A tall stone dam, five levels above the bed, for a deep lake where the banks are high. Water leaves over a spillway.',
    category: 'infrastructure',
    becomes: { feature: 'dam' },
    footprint: { w: 1, h: 1 },
    shapes: ['line'],
    forms: ['from_to', 'at'],
    cost: { stone: 5 },
    workMs: 24 * S,
    instant: false,
    custom: false,
  },
];

export const STOCK_PLACEABLES: readonly PlaceableDefinition[] = stockPlaceables.map((piece) => ({
  ...piece,
  siting: stockSiting[piece.id] ?? [],
}));

function decoration(id: string, title: string, description: string, footprint: { w: number; h: number }, cost: Record<string, number>, workSeconds: number): Omit<PlaceableDefinition, 'siting'> {
  return { ...housing(id, title, description, footprint, cost, workSeconds), category: 'decoration' };
}

/** One placeable per species: instant, free, put `near` a place or `at` a tile, for the user and the director. */
export function animalPlaceable(species: SpeciesDefinition): PlaceableDefinition {
  return {
    id: species.id,
    title: species.title,
    description: `A ${species.title.toLowerCase()} that wanders up to ${species.roam} tiles from where it is put${species.swims ? ' and loves the water' : ''}; appears at once.`,
    category: 'animals',
    becomes: { animal: species.id },
    footprint: { w: 1, h: 1 },
    shapes: ['free_ground'],
    forms: ['near', 'at'],
    cost: {},
    workMs: 0,
    instant: true,
    custom: false,
    siting: [],
  };
}

function housing(id: string, title: string, description: string, footprint: { w: number; h: number }, cost: Record<string, number>, workSeconds: number): Omit<PlaceableDefinition, 'siting'> {
  return { id, title, description, category: 'housing', becomes: { feature: id }, footprint, shapes: ['free_ground'], forms: ['near', 'at'], cost, workMs: workSeconds * S, instant: false, custom: false };
}

/**
 * A kind the user (or one of their agents) adds at run time, as plain data. It becomes both a
 * feature kind and a placeable; the art is supplied by the app under the same id.
 */
export interface CustomKindDefinition {
  /** Namespaced, e.g. `custom:castle_tower`, so it can never collide with a stock id. */
  readonly id: string;
  readonly title: string;
  /** One line for the orchestrator. */
  readonly description: string;
  readonly category: PlaceableCategory;
  readonly footprint: { readonly w: number; readonly h: number };
  readonly blocksMovement: boolean;
  /** Built by villagers from materials, or appears at once. */
  readonly build: { readonly instant: true } | { readonly instant: false; readonly cost: Readonly<Record<string, number>>; readonly workSeconds: number };
  readonly tags?: readonly string[];
}

export const CUSTOM_PREFIX = 'custom:';
export const MAX_CUSTOM_FOOTPRINT = 8;
const MAX_TITLE = 40;
const MAX_DESCRIPTION = 160;
const MAX_TAGS = 8;
const MAX_WORK_SECONDS = 600;
/** Tags that would make the simulation treat a custom thing as something it is not. */
const RESERVED_TAGS = new Set(['site', 'placeholder', 'spring', 'water_source', 'crossing', 'bridge', 'dam', 'choppable', 'quarryable', 'forageable', 'harvestable', 'crop', 'tree']);

/** Checks a custom definition; returns every problem as a readable sentence, or nothing. */
export function validateCustomKind(def: CustomKindDefinition, items: Registry<{ id: string }>): string[] {
  const problems: string[] = [];
  if (typeof def.id !== 'string' || !/^custom:[a-z0-9][a-z0-9_]{0,39}$/.test(def.id)) {
    problems.push(`the id must look like "custom:name" with lower-case letters, digits and underscores (got ${JSON.stringify(def.id)})`);
  }
  if (typeof def.title !== 'string' || def.title.trim() === '' || def.title.length > MAX_TITLE) problems.push(`the title needs 1 to ${MAX_TITLE} characters`);
  if (typeof def.description !== 'string' || def.description.trim() === '' || def.description.length > MAX_DESCRIPTION) problems.push(`the description needs 1 to ${MAX_DESCRIPTION} characters`);
  if (!PLACEABLE_CATEGORIES.includes(def.category)) problems.push(`the category must be one of ${PLACEABLE_CATEGORIES.join(', ')}`);
  const { w, h } = def.footprint ?? { w: 0, h: 0 };
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > MAX_CUSTOM_FOOTPRINT || h > MAX_CUSTOM_FOOTPRINT) {
    problems.push(`the footprint must be whole tiles from 1 by 1 to ${MAX_CUSTOM_FOOTPRINT} by ${MAX_CUSTOM_FOOTPRINT}`);
  }
  if (typeof def.blocksMovement !== 'boolean') problems.push('blocksMovement must be true or false');
  const build = def.build;
  if (build === undefined || typeof build.instant !== 'boolean') problems.push('build must say whether it is instant');
  else if (!build.instant) {
    if (!Number.isFinite(build.workSeconds) || build.workSeconds <= 0 || build.workSeconds > MAX_WORK_SECONDS) problems.push(`work must be between 1 and ${MAX_WORK_SECONDS} seconds`);
    for (const [item, n] of Object.entries(build.cost ?? {})) {
      if (!isMaterial(item) || !items.has(item)) problems.push(`unknown material "${item}"; use wood or stone`);
      else if (!Number.isInteger(n) || n < 0 || n > 50) problems.push(`the amount of ${item} must be a whole number from 0 to 50`);
    }
  }
  const tags = def.tags ?? [];
  if (tags.length > MAX_TAGS) problems.push(`at most ${MAX_TAGS} tags`);
  for (const t of tags) {
    if (typeof t !== 'string' || !/^[a-z0-9_]{1,24}$/.test(t)) problems.push(`tag ${JSON.stringify(t)} must be lower-case letters, digits or underscores`);
    else if (RESERVED_TAGS.has(t)) problems.push(`tag "${t}" is reserved for stock kinds`);
  }
  return problems;
}

export function customFeatureKind(def: CustomKindDefinition): FeatureKind {
  return {
    id: def.id,
    label: def.title,
    tags: ['custom', ...(def.tags ?? [])],
    blocksMovement: def.blocksMovement,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: false,
    footprint: { w: def.footprint.w, h: def.footprint.h },
  };
}

export function customPlaceable(def: CustomKindDefinition): PlaceableDefinition {
  return {
    id: def.id,
    title: def.title,
    description: def.description,
    category: def.category,
    becomes: { feature: def.id },
    footprint: { w: def.footprint.w, h: def.footprint.h },
    shapes: ['free_ground'],
    forms: ['near', 'at'],
    cost: def.build.instant ? {} : { ...def.build.cost },
    workMs: def.build.instant ? 0 : Math.round(def.build.workSeconds * S),
    instant: def.build.instant,
    custom: true,
    siting: [],
  };
}

/** How often a custom kind was placed and when last; decides which ones the orchestrator sees. */
export interface PlaceableUsage {
  readonly placed: number;
  readonly lastMs: number;
}

/**
 * The list of things that can be placed: stock ones from code, custom ones registered at run time.
 * Keeps usage per custom kind so a long list can be cut to the ones that matter.
 */
export class PlaceableCatalog {
  private readonly registry: Registry<PlaceableDefinition>;
  private readonly customDefs = new Map<string, CustomKindDefinition>();
  private readonly usageMap = new Map<string, PlaceableUsage>();
  private readonly kinds: KindRegistries;

  constructor(kinds: KindRegistries, stock: readonly PlaceableDefinition[] = STOCK_PLACEABLES) {
    this.kinds = kinds;
    this.registry = new Registry('placeable');
    for (const p of stock) this.add(p);
    // Every species is a placeable of its own, so animals go through the same entry point as buildings.
    for (const species of kinds.species.all()) this.add(animalPlaceable(species));
  }

  add(p: PlaceableDefinition): void {
    const becomes = p.becomes;
    if ('feature' in becomes && !this.kinds.features.has(becomes.feature)) throw new Error(`Placeable ${p.id}: unknown feature kind "${becomes.feature}".`);
    if ('ground' in becomes && !this.kinds.ground.has(becomes.ground)) throw new Error(`Placeable ${p.id}: unknown ground kind "${becomes.ground}".`);
    if ('animal' in becomes && !this.kinds.species.has(becomes.animal)) throw new Error(`Placeable ${p.id}: unknown species "${becomes.animal}".`);
    for (const item of Object.keys(p.cost)) if (!this.kinds.items.has(item)) throw new Error(`Placeable ${p.id}: unknown item "${item}".`);
    this.registry.register(p);
  }

  get(id: string): PlaceableDefinition | undefined {
    return this.registry.get(id);
  }

  all(): readonly PlaceableDefinition[] {
    return this.registry.all();
  }

  customDefinitions(): readonly CustomKindDefinition[] {
    return [...this.customDefs.values()];
  }

  customDefinition(id: string): CustomKindDefinition | undefined {
    return this.customDefs.get(id);
  }

  /** Registers or replaces a custom kind (validated by the caller). */
  putCustom(def: CustomKindDefinition): 'registered' | 'updated' {
    const kind = customFeatureKind(def);
    const placeable = customPlaceable(def);
    if (this.customDefs.has(def.id)) {
      this.kinds.features.replace(kind);
      this.registry.replace(placeable);
      this.customDefs.set(def.id, def);
      return 'updated';
    }
    // The kind may already be known when registries are shared between worlds; keep one definition.
    if (this.kinds.features.has(kind.id)) this.kinds.features.replace(kind);
    else this.kinds.features.register(kind);
    this.registry.register(placeable);
    this.customDefs.set(def.id, def);
    return 'registered';
  }

  removeCustom(id: string): void {
    this.customDefs.delete(id);
    this.usageMap.delete(id);
    this.registry.unregister(id);
    this.kinds.features.unregister(id);
  }

  noteUsed(id: string, at: number): void {
    const u = this.usageMap.get(id);
    this.usageMap.set(id, { placed: (u?.placed ?? 0) + 1, lastMs: at });
  }

  usage(): Readonly<Record<string, PlaceableUsage>> {
    return Object.fromEntries(this.usageMap);
  }

  restoreUsage(usage: Readonly<Record<string, PlaceableUsage>>): void {
    for (const [id, u] of Object.entries(usage)) this.usageMap.set(id, { ...u });
  }

  /**
   * Stock placeables, then custom ones most recently used first, then most placed, then by id;
   * customs past `maxCustom` are only counted, so the orchestrator's prompt stays bounded.
   */
  forOrchestrator(maxCustom: number): { listed: PlaceableDefinition[]; moreCustom: number } {
    const stock = this.all().filter((p) => !p.custom);
    const customs = this.all()
      .filter((p) => p.custom)
      .sort((a, b) => {
        const ua = this.usageMap.get(a.id);
        const ub = this.usageMap.get(b.id);
        return (ub?.lastMs ?? -1) - (ua?.lastMs ?? -1) || (ub?.placed ?? 0) - (ua?.placed ?? 0) || (a.id < b.id ? -1 : 1);
      });
    return { listed: [...stock, ...customs.slice(0, maxCustom)], moreCustom: Math.max(0, customs.length - maxCustom) };
  }
}
