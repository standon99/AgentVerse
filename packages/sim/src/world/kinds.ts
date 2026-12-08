import { Registry } from '../core/registry.js';
import { STOCK_SPECIES, type SpeciesDefinition } from '../animals/species.js';

/** A kind of ground. Ground never blocks movement; features and deep water do. */
export interface GroundKind {
  readonly id: string;
  readonly label: string;
  /** Multiplies the cost of walking onto the tile. */
  readonly walkCost: number;
  /** Whether saplings can be planted or seed themselves here. */
  readonly fertile: boolean;
  /** Prepared for crops: seeds can be sown here. */
  readonly farmland?: boolean;
  /** Not offered for painting in the map editor: it comes from building something (a road) or is not a ground to choose. */
  readonly unpaintable?: boolean;
}

/** What harvesting a feature gives, and what it leaves behind once used up. */
export interface HarvestSpec {
  readonly item: string;
  readonly amount: number;
  /** How many harvests before the feature is used up. */
  readonly uses: number;
  /** Feature kind left on the tile when used up; null clears the tile. */
  readonly leaves: string | null;
  /** Never used up: every harvest gives the item and the feature stays as it is (a quarry). */
  readonly endless?: boolean;
  /** Simulated ms one harvest takes, when it differs from the action's own time. */
  readonly workMs?: number;
  /** More items given alongside (a ripe crop gives food and seeds). */
  readonly extra?: readonly { readonly item: string; readonly amount: number }[];
}

/** A timed change of kind: growth, regrowth, rot. One outcome is drawn by weight. */
export interface TransitionSpec {
  readonly afterMs: number;
  /** Uniform extra delay in [0, jitterMs), so a forest planted at once does not mature at once. */
  readonly jitterMs: number;
  readonly into: readonly { readonly kind: string | null; readonly weight: number }[];
  /**
   * Growth (a sapling maturing, a crop ripening) rather than decay. Growth happens to the user's
   * own plants too; decay never touches what the user placed or protected.
   */
  readonly growth?: boolean;
}

/** Natural reseeding: a mature tree occasionally drops a sapling nearby. */
export interface SpreadSpec {
  /** Probability per simulated minute. */
  readonly chancePerMinute: number;
  readonly kind: string;
  readonly radius: number;
}

/** A kind of thing that can occupy a tile. At most one feature per tile. */
export interface FeatureKind {
  readonly id: string;
  readonly label: string;
  /**
   * Free-form tags that actions and landmarks select on ("tree", "choppable", "dam"), so a theme
   * can add, say, a "pine" that every tree action already understands.
   */
  readonly tags: readonly string[];
  /** Growth stage name for tagged families such as trees (sapling, young, mature). */
  readonly stage?: string;
  readonly blocksMovement: boolean;
  /** Water treats the tile as an impassable wall (a dam). */
  readonly blocksWater: boolean;
  /** Water rises here (a spring). */
  readonly emitsWater: boolean;
  /** Can be placed on a tile that holds water (dams). */
  readonly placeableOnWater: boolean;
  readonly harvest?: HarvestSpec;
  readonly transition?: TransitionSpec;
  readonly spread?: SpreadSpec;
  /**
   * Tiles covered, anchored at the top-left tile. Default 1 by 1. A multi-tile feature is one
   * feature (one id) on several tiles.
   */
  readonly footprint?: { readonly w: number; readonly h: number };
  /** Villagers may walk over it even on water (a bridge); unlike a dam it lets the water flow on. */
  readonly crossesWater?: boolean;
  /** Rising crops grow this much faster in rain (by weather `cropGrowth`); data so a theme can opt kinds in. */
  readonly rainFed?: boolean;
  /** Every tile of its footprint must hold water (a rowboat); it does not hold the water back. */
  readonly requiresWater?: boolean;
}

export function footprintOf(kind: FeatureKind | undefined): { w: number; h: number } {
  return { w: kind?.footprint?.w ?? 1, h: kind?.footprint?.h ?? 1 };
}

export interface ItemKind {
  readonly id: string;
  readonly label: string;
  /** Most a villager can carry. */
  readonly carryLimit: number;
}

/** Every kind the simulation knows. Shared by the generator, the world and the action catalogue. */
export interface KindRegistries {
  readonly ground: Registry<GroundKind>;
  readonly features: Registry<FeatureKind>;
  readonly items: Registry<ItemKind>;
  readonly species: Registry<SpeciesDefinition>;
}

const MINUTE = 60_000;

export const DEFAULT_GROUND_KINDS: readonly GroundKind[] = [
  { id: 'grass', label: 'grass', walkCost: 1, fertile: true },
  { id: 'meadow', label: 'meadow', walkCost: 1.1, fertile: true },
  { id: 'dirt', label: 'dirt', walkCost: 1, fertile: true },
  { id: 'sand', label: 'sand', walkCost: 1.2, fertile: false },
  { id: 'stone', label: 'stone', walkCost: 1.3, fertile: false },
  // Roads halve the cost of a step, so the pathfinder prefers them.
  { id: 'road', label: 'road', walkCost: 0.5, fertile: false, unpaintable: true },
  { id: 'tilled_soil', label: 'tilled soil', walkCost: 1.1, fertile: false, farmland: true, unpaintable: true },
];


export const DEFAULT_FEATURE_KINDS: readonly FeatureKind[] = [
  {
    id: 'sapling',
    label: 'sapling',
    tags: ['tree', 'plant'],
    stage: 'sapling',
    blocksMovement: false,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: false,
    // A sapling becomes a full tree in 6 to 9.75 simulated minutes (2.25 to 3.75 here, 3.75 to 6 as a young tree).
    transition: { afterMs: 2.25 * MINUTE, jitterMs: 1.5 * MINUTE, into: [{ kind: 'young_tree', weight: 1 }], growth: true },
  },
  {
    id: 'young_tree',
    label: 'young tree',
    tags: ['tree'],
    stage: 'young',
    blocksMovement: true,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: false,
    transition: { afterMs: 3.75 * MINUTE, jitterMs: 2.25 * MINUTE, into: [{ kind: 'tree', weight: 1 }], growth: true },
  },
  {
    id: 'tree',
    label: 'tree',
    // Mature trees double as rough shelter in a storm when no hut is near.
    tags: ['tree', 'choppable', 'cover', 'shade'],
    stage: 'mature',
    blocksMovement: true,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: false,
    harvest: { item: 'wood', amount: 3, uses: 1, leaves: 'stump' },
    spread: { chancePerMinute: 0.02, kind: 'sapling', radius: 2 },
  },
  {
    id: 'stump',
    label: 'stump',
    tags: ['stump', 'clearable'],
    blocksMovement: false,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: false,
    harvest: { item: 'wood', amount: 1, uses: 1, leaves: null },
    // A stump sprouts again (four times in five, where a tree may stand) or rots away, within one
    // to three minutes. The jitter stops a second short of two minutes so that, with the world's
    // one-second growth step, the change always lands inside the three.
    transition: {
      afterMs: MINUTE,
      jitterMs: 2 * MINUTE - 1000,
      into: [
        { kind: 'sapling', weight: 4 },
        { kind: null, weight: 1 },
      ],
    },
  },
  {
    id: 'rock',
    label: 'rock',
    tags: ['rock', 'quarryable'],
    blocksMovement: true,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: false,
    harvest: { item: 'stone', amount: 1, uses: 3, leaves: 'pebbles' },
  },
  {
    id: 'pebbles',
    label: 'pebbles',
    tags: ['decoration'],
    blocksMovement: false,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: false,
    // Pebbles are what a gathered-out rock leaves; after a long while they settle into a rock again
    // (growth, so the user's pebbles do too). The theme sets the delay; the world caps the rock count.
    transition: { afterMs: 40 * MINUTE, jitterMs: 0, into: [{ kind: 'rock', weight: 1 }], growth: true },
  },
  {
    id: 'bush',
    label: 'berry bush',
    tags: ['bush', 'forageable', 'plant'],
    blocksMovement: true,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: false,
    harvest: { item: 'berries', amount: 2, uses: 1, leaves: 'bare_bush' },
  },
  {
    id: 'bare_bush',
    label: 'bare bush',
    tags: ['bush', 'plant'],
    blocksMovement: true,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: false,
    transition: { afterMs: 5 * MINUTE, jitterMs: 5 * MINUTE, into: [{ kind: 'bush', weight: 1 }], growth: true },
  },
  {
    id: 'flowers',
    label: 'flowers',
    tags: ['decoration', 'plant'],
    blocksMovement: false,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: false,
  },
  {
    id: 'dam',
    label: 'dam',
    tags: ['dam', 'built'],
    // Walkable, spillway included. The flag is no longer a hole in the water map: the crest is
    // raised ground. It still lets a walker cross the shallow spillway, and marks the tile as a dam.
    blocksMovement: false,
    blocksWater: true,
    emitsWater: false,
    placeableOnWater: true,
  },
  {
    id: 'spring',
    label: 'spring',
    tags: ['spring', 'water_source'],
    blocksMovement: true,
    blocksWater: false,
    emitsWater: true,
    placeableOnWater: true,
  },
  {
    id: 'bridge',
    label: 'bridge',
    tags: ['bridge', 'crossing', 'built'],
    blocksMovement: false,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: true,
    crossesWater: true,
  },
  built('wall', 'wall', ['wall', 'built'], true),
  built('gate', 'gate', ['gate', 'crossing', 'built'], false),
  built('fence', 'fence', ['fence', 'built'], true),
  {
    id: 'crop_seedling',
    label: 'seedlings',
    tags: ['crop', 'plant'],
    stage: 'seedling',
    blocksMovement: false,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: false,
    rainFed: true,
    transition: { afterMs: 2 * MINUTE, jitterMs: MINUTE, into: [{ kind: 'crop_growing', weight: 1 }], growth: true },
  },
  {
    id: 'crop_growing',
    label: 'growing crops',
    tags: ['crop', 'plant'],
    stage: 'growing',
    blocksMovement: false,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: false,
    rainFed: true,
    transition: { afterMs: 3 * MINUTE, jitterMs: MINUTE, into: [{ kind: 'crop_ripe', weight: 1 }], growth: true },
  },
  {
    id: 'crop_ripe',
    label: 'ripe crops',
    tags: ['crop', 'plant', 'harvestable'],
    stage: 'ripe',
    blocksMovement: false,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: false,
    harvest: { item: 'food', amount: 3, uses: 1, leaves: null, extra: [{ item: 'seeds', amount: 2 }] },
    // Left too long, a crop withers and the soil is free again.
    transition: { afterMs: 20 * MINUTE, jitterMs: 5 * MINUTE, into: [{ kind: null, weight: 1 }] },
  },
  { ...built('hut', 'hut', ['building', 'shelter', 'home', 'built'], true), footprint: { w: 2, h: 2 } },
  { ...built('storehouse', 'storehouse', ['building', 'shelter', 'store', 'built'], true), footprint: { w: 3, h: 2 } },
  { ...built('town_hall', 'town hall', ['building', 'shelter', 'civic', 'built'], true), footprint: { w: 4, h: 3 } },
  { ...built('shop', 'shop', ['building', 'shelter', 'built'], true), footprint: { w: 3, h: 2 } },
  { ...built('tavern', 'tavern', ['building', 'shelter', 'built'], true), footprint: { w: 3, h: 3 } },
  { ...built('townhouse', 'townhouse', ['building', 'shelter', 'home', 'built'], true), footprint: { w: 2, h: 2 } },
  { ...built('cottage', 'cottage', ['building', 'shelter', 'home', 'built'], true), footprint: { w: 3, h: 2 } },
  { ...built('house', 'house', ['building', 'shelter', 'home', 'built'], true), footprint: { w: 3, h: 2 } },
  { ...built('courtyard_house', 'courtyard house', ['building', 'shelter', 'home', 'built'], true), footprint: { w: 4, h: 3 } },
  { ...built('workshop', 'workshop', ['building', 'shelter', 'built'], true), footprint: { w: 3, h: 2 } },
  { ...built('library', 'library', ['building', 'shelter', 'civic', 'built'], true), footprint: { w: 3, h: 2 } },
  { ...built('watchtower', 'watchtower', ['building', 'shelter', 'built'], true), footprint: { w: 2, h: 2 } },
  { ...built('stone_keep', 'stone keep', ['building', 'shelter', 'civic', 'built'], true), footprint: { w: 4, h: 4 } },
  { ...built('fountain', 'fountain', ['built', 'monument'], true), footprint: { w: 2, h: 2 } },
  built('statue', 'statue', ['built', 'monument'], true),
  { ...built('bench', 'bench', ['built', 'seat'], true), footprint: { w: 2, h: 1 } },
  built('campfire', 'campfire', ['built', 'fire', 'light'], true),
  // Something to read, not to bump into: walkers pass over it.
  built('signpost', 'signpost', ['built', 'sign'], false),
  built('hay_bale', 'hay bale', ['built', 'farm_prop'], true),
  built('barrel', 'barrel', ['built', 'yard_prop'], true),
  built('crate', 'crate', ['built', 'yard_prop'], true),
  built('sacks', 'sacks', ['built', 'farm_prop'], true),
  built('woodpile', 'woodpile', ['built', 'yard_prop'], true),
  built('flower_planter', 'flower planter', ['built', 'yard_prop'], true),
  built('scarecrow', 'scarecrow', ['built', 'farm_prop'], true),
  { ...built('cart', 'cart', ['built', 'vehicle'], true), footprint: { w: 2, h: 1 } },
  { ...built('wagon', 'wagon', ['built', 'vehicle'], true), footprint: { w: 2, h: 1 } },
  // Floats: only on water, and the water flows on around it.
  { ...built('rowboat', 'rowboat', ['built', 'boat'], true), footprint: { w: 2, h: 1 }, placeableOnWater: true, requiresWater: true },
  // A working quarry: stone for the asking, 12 s a load, never exhausted.
  {
    ...built('quarry', 'quarry', ['quarryable', 'quarry', 'built'], true),
    footprint: { w: 2, h: 2 },
    harvest: { item: 'stone', amount: 1, uses: 1, leaves: null, endless: true, workMs: 12 * MINUTE / 60 },
  },
  // A mine: a hole dug into any dry ground, stone for the asking, 10 s a load, never exhausted.
  {
    ...built('mine', 'mine', ['quarryable', 'quarry', 'mine', 'built'], true),
    footprint: { w: 2, h: 2 },
    harvest: { item: 'stone', amount: 1, uses: 1, leaves: null, endless: true, workMs: 10 * MINUTE / 60 },
  },
  built('well', 'well', ['building', 'water_point', 'built'], true),
  { ...built('market_stall', 'market stall', ['building', 'market', 'built'], true), footprint: { w: 2, h: 1 } },
  built('lamp_post', 'lamp post', ['light', 'built'], true),
  {
    // One feature covering what is being built; its footprint is set per site.
    id: 'construction_site',
    label: 'construction site',
    tags: ['site'],
    blocksMovement: false,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: true,
  },
  {
    // Stands in for a custom kind whose definition is missing after a restore. Inert, removable.
    id: 'placeholder',
    label: 'unknown thing',
    tags: ['placeholder'],
    blocksMovement: true,
    blocksWater: false,
    emitsWater: false,
    placeableOnWater: true,
  },
];

function built(id: string, label: string, tags: readonly string[], blocksMovement: boolean): FeatureKind {
  return { id, label, tags, blocksMovement, blocksWater: false, emitsWater: false, placeableOnWater: false };
}

export const DEFAULT_ITEM_KINDS: readonly ItemKind[] = [
  { id: 'wood', label: 'wood', carryLimit: 8 },
  { id: 'stone', label: 'stone', carryLimit: 8 },
  { id: 'fish', label: 'fish', carryLimit: 6 },
  { id: 'berries', label: 'berries', carryLimit: 8 },
  { id: 'food', label: 'food', carryLimit: 9 },
  { id: 'seeds', label: 'seeds', carryLimit: 10 },
];

/** Fresh registries holding the built-in kinds. Fresh each time, so a theme can extend its own copy. */
export function createDefaultKinds(): KindRegistries {
  return {
    ground: new Registry('ground kind', DEFAULT_GROUND_KINDS),
    features: new Registry('feature kind', DEFAULT_FEATURE_KINDS),
    items: new Registry('item kind', DEFAULT_ITEM_KINDS),
    species: new Registry('animal species', STOCK_SPECIES),
  };
}

export function hasTag(kind: FeatureKind, tag: string): boolean {
  return kind.tags.includes(tag);
}
