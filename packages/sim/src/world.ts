import { CART_LIMIT, cartAmount, gatherMaterial, parkCart } from './villagers/cart.js';
import { AnimalSystem } from './animals/animal-system.js';
import type { AnimalState, AnimalView } from './animals/animal.js';
import { ActionCatalog } from './actions/action-catalog.js';
import type { ActionDefinition, Intent, IntentResult } from './actions/action-types.js';
import { startFollowUp } from './actions/follow-up.js';
import { IntentValidator, mayReplace } from './actions/intent-validator.js';
import type { RuleRegistries } from './actions/rules.js';
import type { SimServices } from './actions/sim-services.js';
import { AutonomyPlanner, type AutonomyOption, type AutonomyState } from './autonomy/autonomy-planner.js';
import { EventBus } from './core/event-bus.js';
import { formatPoint, normalizeRect, type Point, type Rect } from './core/geometry.js';
import { IdSource } from './core/id-source.js';
import { SeededRandom } from './core/random.js';
import type { IntentSource, SimEvent } from './events.js';
import { applyThemeToKinds, WILD_MEADOW, type WorldTheme } from './generation/theme.js';
import { WorldGenerator } from './generation/world-generator.js';
import { ActionDescriber, type ActionDescription } from './llm/action-describer.js';
import { DigestBuilder } from './llm/digest.js';
import { parseDirectorPlan } from './llm/director-plan.js';
import { readSnapshot, SNAPSHOT_FORMAT, SNAPSHOT_VERSION, type WorldSnapshot } from './persistence/snapshot.js';
import { mapData, validateTerrain, type MapData } from './persistence/map-data.js';
import { prepareMap, wipedMap } from './persistence/map-change.js';
import { DEFAULT_MAP_HEIGHT, DEFAULT_MAP_WIDTH, growMap } from './generation/grow-map.js';
import { Pathfinder, WorldWalkability } from './villagers/pathfinder.js';
import { TaskRunner } from './villagers/task-runner.js';
import { NEED_DRIFT_PER_SECOND, NEED_IDS, Villager, type Task, type VillagerState, type VillagerView } from './villagers/villager.js';
import { WaterSystem, type WaterField } from './water/water-system.js';
import { createDefaultKinds, hasTag, type KindRegistries } from './world/kinds.js';
import { defaultLandmarkDetectors, LandmarkIndex, type Landmark, type LandmarkDetector } from './world/landmarks.js';
import type { MapView } from './world/map-view.js';
import { NatureSystem, type NatureState } from './world/nature.js';
import { ProtectionPolicy, type ProtectedZone } from './world/protection.js';
import { DEFAULT_CLOCK, SimClock, isDayPhase, type ClockConfig, type DayPhase } from './world/sim-clock.js';
import { TileGrid, type FeatureView } from './world/tile-grid.js';
import { WorldEditor } from './world/world-editor.js';
import { ConstructionService } from './building/construction.js';
import { Stockpile, type StockLedger } from './building/stockpile.js';
import { RESERVED_STOCK } from './demo/clear-village.js';
import { Registry } from './core/registry.js';
import { PlaceableCatalog, validateCustomKind, type CustomKindDefinition, type PlaceableUsage } from './building/placeables.js';
import { PlacementPlanner, type PlacementPlan, type PlacementRequest } from './building/placement-planner.js';
import { repairLegacyDams } from './building/dam-planner.js';
import { PlaceableDescriber, type PlaceableDescription } from './llm/placeable-describer.js';
import { WEATHER_EFFECTS, WeatherSystem, isWeatherKind, type WeatherKind, type WeatherState } from './world/weather.js';
import type { PlacementRejection, PlacementSource } from './events.js';
import { copyFeature, type Feature } from './world/tile-grid.js';
import { footprintOf, type FeatureKind } from './world/kinds.js';
import { countResources, isGameMode, materialAmounts, type GameMode, type ResourceCounts } from './building/game-mode.js';
import { materialSources, siteBlockedReason } from './autonomy/autonomy-planner.js';
import { FEATURE_VARIANT_LIMIT, isFeatureVariant } from './world/feature-variant.js';

/** Code-supplied extensions. Must be the same when restoring a snapshot as when it was made. */
export interface WorldExtensions {
  readonly kinds?: KindRegistries;
  readonly actions?: readonly ActionDefinition[];
  readonly rules?: RuleRegistries;
  readonly autonomyOptions?: readonly AutonomyOption[];
  readonly landmarkDetectors?: readonly LandmarkDetector[];
}

export interface WorldOptions extends WorldExtensions {
  readonly seed: number | string;
  readonly width?: number;
  readonly height?: number;
  readonly theme?: WorldTheme;
  readonly villagerCount?: number;
  readonly clock?: Partial<ClockConfig>;
  readonly autonomy?: { readonly enabled?: boolean; readonly intervalMs?: number };
  /** A new world starts in survival unless told otherwise. */
  readonly mode?: GameMode;
}

/** A hand-built map, mainly for tests and tools: the grid as made, plus who stands where. */
export interface WorldParts extends WorldExtensions {
  readonly seed: number | string;
  readonly grid: TileGrid;
  readonly ids?: IdSource;
  readonly theme?: WorldTheme;
  readonly villagers?: readonly { readonly id: string; readonly name: string; readonly at: Point }[];
  readonly treeTarget?: number;
  readonly clock?: Partial<ClockConfig>;
  readonly autonomy?: { readonly enabled?: boolean; readonly intervalMs?: number };
  /** A hand-built map is a tool's or a test's: creative unless told otherwise. */
  readonly mode?: GameMode;
}

/** Changes only the user may make directly, without a villager: painting, placing, protecting. */
export type UserEdit =
  /** `variant` picks which of the kind's pictures it is drawn with (a whole number below `FEATURE_VARIANT_LIMIT`); left out, one is drawn from the seeded source. */
  | { readonly type: 'placeFeature'; readonly x: number; readonly y: number; readonly kind: string; readonly variant?: number }
  | { readonly type: 'restoreDam'; readonly x: number; readonly y: number; readonly id: string; readonly group: string; readonly dam: NonNullable<Feature['dam']> }
  | { readonly type: 'removeFeature'; readonly x: number; readonly y: number }
  /** Paints a tile's ground. Refused under water, a road or something built; a tile already of that ground is left alone. */
  | { readonly type: 'setGround'; readonly x: number; readonly y: number; readonly ground: string }
  /** Puts back ground an earlier edit replaced (undoing a road): the painting rules do not apply, only that the tile and ground exist. */
  | { readonly type: 'restoreGround'; readonly x: number; readonly y: number; readonly ground: string }
  | { readonly type: 'setElevation'; readonly x: number; readonly y: number; readonly elevation: number }
  | { readonly type: 'protectZone'; readonly id: string; readonly label: string; readonly rect: Rect }
  | { readonly type: 'unprotectZone'; readonly id: string }
  /** Drags a feature (any tile of it) so its top-left tile lands on `to`; the whole footprint moves. */
  | { readonly type: 'moveFeature'; readonly from: Point; readonly to: Point }
  /** Takes an animal out of the world. */
  | { readonly type: 'removeAnimal'; readonly id: string }
  /** Shows this weather and keeps it: the world's own weather changes are suspended until released. */
  | { readonly type: 'holdWeather'; readonly weather: string }
  /** Lets the weather change by itself again, from where it is. */
  | { readonly type: 'releaseWeather' }
  | { readonly type: 'setTimeOfDay'; readonly choice: string };

/** What became of a placement request. */
export type PlacementResult =
  | {
      readonly accepted: true;
      readonly placementId: string;
      readonly placeable: string;
      readonly siteIds: readonly string[];
      /** "a road (12 tiles with 2 bridge tiles) at 10,4; needs 4 wood and about 52 s of work" */
      readonly summary: string;
      readonly advice: readonly string[];
      readonly tiles: readonly Point[];
      readonly cost: Readonly<Record<string, number>>;
    }
  | { readonly accepted: false; readonly code: PlacementRejection; readonly reason: string };

/**
 * A placement worked out but not built: which tiles, what cost. `tileKinds[i]` is what will
 * really be built on `tiles[i]` (a wall run shows its gates, a road its bridge pieces), in the
 * order the construction sites would be made.
 */
export type PlacementPreview =
  | { readonly ok: true; readonly placeable: string; readonly tiles: readonly Point[]; readonly tileKinds: readonly string[]; readonly dam?: { readonly axis: 'row' | 'column'; readonly spillway: Point }; readonly pieces: number; readonly cost: Readonly<Record<string, number>>; readonly workMs: number; readonly summary: string; readonly advice: readonly string[] }
  | { readonly ok: false; readonly code: PlacementRejection; readonly reason: string };

/** Customs past this many are counted rather than listed to the orchestrator. */
export const MAX_CUSTOM_LISTED = 8;

export type EditResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** An edit that has been checked: either why not, or the change to make. Checking changes nothing. */
type EditPlan = { readonly ok: false; readonly reason: string } | { readonly ok: true; readonly apply: () => void };

/** Where an animal now stands after the user put it down. */
export type AnimalPlaceResult = { readonly ok: true; readonly at: Point } | { readonly ok: false; readonly reason: string };

/** Where a placed villager now stands and who is close by (for a later "share context" gesture). */
export type PlaceResult =
  | { readonly ok: true; readonly at: Point; readonly nearby: readonly string[] }
  | { readonly ok: false; readonly reason: string };

/** Villagers this close (in tiles, any direction) to a drop count as nearby. */
export const NEARBY_TILES = 2;
/** Longest villager name accepted by `renameVillager`. */
export const MAX_NAME_LENGTH = 40;
/** Most villagers `addInhabitant` lets live in the village. */
export const MAX_VILLAGERS = 24;
/** Villager ids end up in file paths, so they are kept to these characters. */
const VILLAGER_ID = /^[A-Za-z0-9_-]{1,200}$/;

/** What became of someone moving into the village. */
export type AddInhabitantResult = { readonly ok: true; readonly villager: VillagerView } | { readonly ok: false; readonly reason: string };
/** Feature tags that mean something was built (not grown): ground under them is not repainted. Customs and sites count too. */
const BUILT_TAGS: readonly string[] = ['built', 'custom', 'site', 'placeholder'];

/** Ticks longer than this are split, so a large `step` behaves like many small ones. */
const MAX_TICK_MS = 250;
const NATURE = { growthEveryMs: 1000, spreadEveryMs: 10_000 };
const MAX_NOTES = 10;

interface WorldInit {
  readonly seed: number | string;
  readonly theme: WorldTheme;
  readonly grid: TileGrid;
  readonly ids: IdSource;
  readonly clock: SimClock;
  readonly rng: SeededRandom;
  readonly zones: readonly ProtectedZone[];
  readonly villagers: readonly VillagerState[];
  readonly start: Point;
  readonly treeTarget: number;
  readonly rockTarget: number;
  readonly animals?: readonly AnimalState[];
  readonly stock?: StockLedger;
  readonly nature?: NatureState;
  readonly autonomy?: AutonomyState;
  readonly notes: readonly string[];
  readonly lastPhase?: DayPhase;
  readonly mapVersion?: number;
  readonly expandedFrom?: WorldSnapshot['expandedFrom'];
  readonly weather?: WeatherState;
  readonly customKinds?: readonly CustomKindDefinition[];
  readonly placeableUsage?: Readonly<Record<string, PlaceableUsage>>;
  readonly warnings?: readonly string[];
  readonly mode: GameMode;
  readonly ext: WorldExtensions;
}

/**
 * The village world. Deterministic: the same seed and the same calls (intents, edits, steps of
 * the same sizes) give the same state. Time moves only through `step`.
 *
 * Villagers change the world only through `submitIntent`, from the user, the director or
 * autonomy alike, and every intent is validated against the live world first.
 */
export class World {
  readonly seed: number | string;
  readonly theme: WorldTheme;
  readonly kinds: KindRegistries;
  readonly catalog: ActionCatalog;
  readonly clock: SimClock;
  readonly autonomy: AutonomyPlanner;
  readonly placeables: PlaceableCatalog;
  private readonly weatherSystem: WeatherSystem;
  private readonly construction: ConstructionService;
  private readonly animalSystem: AnimalSystem;
  private readonly stockpile: Stockpile;
  private readonly planner: PlacementPlanner;
  private readonly restoreWarnings: readonly string[];
  private readonly grid: TileGrid;
  private readonly expandedFrom: WorldSnapshot['expandedFrom'];
  private readonly extensions: WorldExtensions;
  private readonly bus = new EventBus<SimEvent>();
  private readonly rng: SeededRandom;
  private readonly ids: IdSource;
  private readonly editor: WorldEditor;
  private readonly protection: ProtectionPolicy;
  private readonly landmarkIndex: LandmarkIndex;
  private readonly villagerMap = new Map<string, Villager>();
  private readonly validator: IntentValidator;
  private readonly runner: TaskRunner;
  private readonly nature: NatureSystem;
  private readonly sim: SimServices;
  private readonly start: Point;
  private readonly treeTarget: number;
  private readonly rockTarget: number;
  private readonly notes: string[];
  private lastPhase: DayPhase;
  /** Stops a lake-clear from reacting to the water event its own removals might cause. */
  private clearingLake = false;
  private modeValue: GameMode;

  private constructor(init: WorldInit) {
    this.seed = init.seed;
    this.modeValue = init.mode;
    this.theme = init.theme;
    this.kinds = init.ext.kinds ?? createDefaultKinds();
    applyThemeToKinds(init.theme, this.kinds);
    this.catalog = new ActionCatalog(this.kinds, init.ext.actions, init.ext.rules);
    this.grid = init.grid;
    this.expandedFrom = init.expandedFrom;
    this.ids = init.ids;
    this.extensions = init.ext;
    this.clock = init.clock;
    this.rng = init.rng;
    this.start = init.start;
    this.treeTarget = init.treeTarget;
    this.rockTarget = init.rockTarget;
    this.notes = [...init.notes];
    this.editor = new WorldEditor({ grid: this.grid, kinds: this.kinds, water: new WaterSystem(), bus: this.bus, clock: this.clock, rng: this.rng, ids: this.ids, expandedFrom: this.expandedFrom });
    // Old one-tile dams have no crest stored. Give each one before the first water pass.
    repairLegacyDams(this.grid, () => this.editor.previewWater(new Map()));
    // Water is derived from terrain, never stored; compute it before anything looks.
    this.editor.recomputeWater();
    // After the first pass, so a lake that fills later takes the trees with it, and generation does not.
    this.bus.subscribe((event) => {
      if (event.type === 'waterChanged') this.clearDrownedWild(event.changes);
    });
    // Restored worlds carry on the change counter, so movement plans compare exactly as before saving.
    if (init.mapVersion !== undefined) this.grid.restoreVersion(init.mapVersion);
    this.protection = new ProtectionPolicy(this.grid, init.zones);
    this.restoreWarnings = init.warnings ?? [];
    this.placeables = new PlaceableCatalog(this.kinds);
    for (const def of init.customKinds ?? []) this.placeables.putCustom(def);
    if (init.placeableUsage !== undefined) this.placeables.restoreUsage(init.placeableUsage);
    this.weatherSystem = new WeatherSystem(this.theme.weather, this.rng, init.weather ?? WeatherSystem.initial(this.theme.weather, this.rng));
    this.landmarkIndex = new LandmarkIndex(
      () => ({ grid: this.grid, kinds: this.kinds, water: this.editor.waterField }),
      init.ext.landmarkDetectors ?? defaultLandmarkDetectors(),
      this.theme.landmarkLabels,
    );
    for (const state of init.villagers) this.villagerMap.set(state.id, new Villager(state));
    this.grid.cartOccupies = (at) => {
      for (const v of this.villagerMap.values()) {
        if (v.cart === undefined) continue;
        if (v.cart.x === at.x && v.cart.y === at.y) return true;
        if (v.movement !== null && v.x === at.x && v.y === at.y) return true;
      }
      return false;
    };
    this.animalSystem = new AnimalSystem({ grid: this.grid, kinds: this.kinds, bus: this.bus, clock: this.clock, rng: this.rng, ids: this.ids, weather: this.weatherSystem }, init.animals ?? []);
    this.stockpile = new Stockpile({ grid: this.grid, kinds: this.kinds, bus: this.bus, clock: this.clock }, init.stock);
    this.editor.onFeatureGone((before, now) => this.stockpile.featureGone(before, now));
    const walk = new WorldWalkability(this.grid, this.kinds);
    this.construction = new ConstructionService({
      grid: this.grid,
      kinds: this.kinds,
      editor: this.editor,
      protection: this.protection,
      catalog: this.placeables,
      bus: this.bus,
      clock: this.clock,
      ids: this.ids,
      villagers: this.villagerMap,
      animals: this.animalSystem,
      stock: this.stockpile,
      note: (line) => this.note(line),
      endTasksOn: (featureId, reason) => this.endTasksOn(featureId, reason),
    });
    this.sim = {
      grid: this.grid,
      kinds: this.kinds,
      editor: this.editor,
      protection: this.protection,
      clock: this.clock,
      rng: this.rng,
      walk,
      pathfinder: new Pathfinder(walk),
      landmarks: this.landmarkIndex,
      villagers: this.villagerMap,
      construction: this.construction,
      weather: this.weatherSystem,
      stock: this.stockpile,
      animals: this.animalSystem,
      place: (request) => {
        const result = this.place(request);
        return result.accepted ? { ok: true } : { ok: false, reason: result.reason };
      },
      previewPlacement: (request) => this.previewPlacement(request),
    };
    this.planner = new PlacementPlanner({
      grid: this.grid,
      kinds: this.kinds,
      protection: this.protection,
      walk,
      landmarks: this.landmarkIndex,
      villagers: this.villagerMap,
      catalog: this.placeables,
      editor: this.editor,
      animals: this.animalSystem,
      start: this.start,
    });
    this.validator = new IntentValidator(this.sim, this.catalog);
    this.runner = new TaskRunner({ sim: this.sim, catalog: this.catalog, validator: this.validator, bus: this.bus, ids: this.ids, note: (line) => this.note(line), afterFinished: (villager, action, task) => this.followUp(villager, action, task) });
    this.nature = new NatureSystem(this.sim, { ...NATURE, maxTrees: this.treeTarget, maxRocks: this.rockTarget }, init.nature);
    const autonomyDeps = {
      sim: this.sim,
      submit: (intent: Intent) => this.submitIntent(intent),
      treeCount: () => this.nature.treeCount(),
      treeTarget: () => this.treeTarget,
      ...(init.ext.autonomyOptions !== undefined ? { options: init.ext.autonomyOptions } : {}),
      ...(init.autonomy !== undefined ? { state: init.autonomy } : {}),
    };
    this.autonomy = new AutonomyPlanner(autonomyDeps);
    this.lastPhase = init.lastPhase ?? this.clock.phase;
  }

  /** Copies the place without its villagers. */
  snapshotMap(): MapData {
    return mapData(this.snapshot());
  }

  /** Prepares a world with this map and the current villagers, ready to replace this world. */
  prepareMap(raw: unknown, wiping = false): World {
    return prepareMap(this, raw, wiping);
  }

  /** Takes a map, ending the old tasks and announcing the replacement to subscribers. */
  takeMap(raw: unknown): World {
    const replacement = this.prepareMap(raw);
    this.announceMapChange(replacement);
    return replacement;
  }

  /** Prepares a copy with built objects and made ground removed. */
  prepareWipe(): World {
    return this.prepareMap(wipedMap(this), true);
  }

  /** Ends tasks on the departing map before a prepared replacement is published. */
  announceMapChange(replacement: World): void {
    for (const villager of this.villagerMap.values()) this.cancelTask(villager.id, 'user');
    this.bus.emit({ type: 'mapChanged', timeMs: this.timeMs, world: replacement });
  }

  /** Extends a restored town when it is smaller than the current default. */
  growMap(): World {
    if (this.map.width >= DEFAULT_MAP_WIDTH && this.map.height >= DEFAULT_MAP_HEIGHT) return this;
    const expanded = growMap(this.snapshot(), this.map, this.kinds);
    return this.fork(expanded);
  }

  /** Generates a new world from a seed and a theme. */
  static generate(options: WorldOptions): World {
    const theme = options.theme ?? WILD_MEADOW;
    const kinds = options.kinds ?? createDefaultKinds();
    const count = options.villagerCount ?? 8;
    const generated = new WorldGenerator().generate({
      width: options.width ?? DEFAULT_MAP_WIDTH,
      height: options.height ?? DEFAULT_MAP_HEIGHT,
      seed: options.seed,
      theme,
      kinds,
      villagerCount: count,
    });
    const names = theme.villagerNames;
    const villagers = generated.spawnPoints.map((at, i) => {
      const base = names[i % names.length] ?? `Villager`;
      const name = i < names.length ? base : `${base} ${Math.floor(i / names.length) + 1}`;
      return Villager.create(name.toLowerCase().replace(/[^a-z0-9]+/g, '_'), name, at).toState();
    });
    const world = new World({
      seed: options.seed,
      theme,
      grid: generated.grid,
      ids: generated.ids,
      clock: new SimClock({ ...DEFAULT_CLOCK, ...options.clock }),
      rng: new SeededRandom(options.seed).fork('runtime'),
      zones: [],
      villagers,
      start: generated.start,
      treeTarget: generated.treeTarget,
      rockTarget: generated.rockTarget,
      notes: [],
      mode: options.mode ?? 'survival',
      ext: { ...options, kinds },
    });
    world.configureAutonomy(options.autonomy);
    return world;
  }

  /** Builds a world around a hand-made grid. Features already on the grid are kept as they are. */
  static fromParts(parts: WorldParts): World {
    const grid = parts.grid;
    let trees = 0;
    // Rocks, and the pebbles a worked-out rock leaves (which settle back into one), are what may grow back.
    let rocks = 0;
    const kinds = parts.kinds ?? createDefaultKinds();
    for (const f of grid.allFeatures()) {
      const kind = kinds.features.get(f.kind);
      if (kind !== undefined && hasTag(kind, 'tree')) trees++;
      if (kind !== undefined && (hasTag(kind, 'rock') || f.kind === 'pebbles')) rocks++;
    }
    const villagers = (parts.villagers ?? []).map((v) => Villager.create(v.id, v.name, v.at).toState());
    const world = new World({
      seed: parts.seed,
      theme: parts.theme ?? WILD_MEADOW,
      grid,
      ids: parts.ids ?? new IdSource({ f: highestNumber(grid.allFeatures().map((f) => f.id), 'f') }),
      clock: new SimClock({ ...DEFAULT_CLOCK, ...parts.clock }),
      rng: new SeededRandom(parts.seed).fork('runtime'),
      zones: [],
      villagers,
      start: villagers[0] !== undefined ? { x: villagers[0].x, y: villagers[0].y } : { x: Math.floor(grid.width / 2), y: Math.floor(grid.height / 2) },
      treeTarget: parts.treeTarget ?? trees,
      rockTarget: rocks,
      notes: [],
      mode: parts.mode ?? 'creative',
      ext: { ...parts, kinds },
    });
    world.configureAutonomy(parts.autonomy);
    return world;
  }

  /** Continues a world from `snapshot()`. Extensions must match those the world was made with. */
  static restore(raw: unknown, ext: WorldExtensions = {}): World {
    const s = readSnapshot(raw);
    validateTerrain(s);
    const kinds = ext.kinds ?? createDefaultKinds();
    const warnings: string[] = [];
    const customIds = new Set<string>();
    const customKinds: CustomKindDefinition[] = [];
    for (const saved of s.customKinds) {
      const def = saved.build?.instant === false
        ? { ...saved, build: { ...saved.build, cost: materialAmounts(saved.build.cost ?? {}) } }
        : saved;
      const problems = validateCustomKind(def, kinds.items);
      if (problems.length > 0) warnings.push(`custom kind ${def.id} was not restored: ${problems.join('; ')}`);
      else {
        customKinds.push(def);
        customIds.add(def.id);
      }
    }
    const knownFeature = (id: string): boolean => kinds.features.has(id) || customIds.has(id);
    const grid = new TileGrid(s.width, s.height, s.ground.palette[0] ?? 'grass');
    const missingGround = new Set<string>();
    s.ground.tiles.forEach((p, i) => {
      const { x, y } = grid.pointOf(i);
      const g = s.ground.palette[p] ?? 'grass';
      if (!kinds.ground.has(g)) missingGround.add(g);
      grid.setGround(x, y, kinds.ground.has(g) ? g : 'grass');
      grid.setElevation(x, y, s.elevation[i] ?? 0);
    });
    for (const g of missingGround) warnings.push(`ground kind "${g}" is unknown here; it was restored as grass`);
    for (const i of s.userTiles) {
      const { x, y } = grid.pointOf(i);
      grid.markUserTile(x, y, true);
    }
    for (const raw of s.features) {
      const f = copyFeature(raw);
      // A kind this build does not know (a custom kind whose definition is gone) becomes an inert
      // placeholder of the same size, so the map keeps its shape and nothing crashes.
      if (!knownFeature(f.kind)) {
        warnings.push(`feature ${f.id} at ${f.x},${f.y} is of unknown kind "${f.kind}"; kept as a placeholder`);
        f.kind = 'placeholder';
        f.changeAtMs = null;
      }
      if (f.site) f.site = { ...f.site, needs: materialAmounts(f.site.needs), delivered: materialAmounts(f.site.delivered) };
      const becomes = f.site?.becomes;
      if (f.site !== undefined && becomes !== undefined && 'feature' in becomes && !knownFeature(becomes.feature)) {
        warnings.push(`site ${f.id} was to become unknown kind "${becomes.feature}"; it will become a placeholder`);
        f.site = { ...f.site, becomes: { feature: 'placeholder' } };
      }
      grid.addFeature(f);
    }
    // Animals of a species this build does not know cannot be drawn or moved: they are dropped, and said so.
    const animals = s.animals.filter((a) => {
      const known = kinds.species.has(a.species);
      if (!known) warnings.push(`animal ${a.id} is of unknown species "${a.species}"; it was dropped`);
      return known;
    });
    // Village setup can reserve stock while the old storehouses are gone.
    const storeIds = new Set(grid.allFeatures().filter((f) => f.site === undefined && kinds.features.get(f.kind)?.tags.includes('store') === true).map((f) => f.id));
    const stock = Object.fromEntries(Object.entries(s.stock).filter(([id]) => storeIds.has(id) || id === RESERVED_STOCK));
    const ids = { ...s.ids };
    const featureNumber = highestNumber([...s.features.map(({ id }) => id),
      ...s.villagers.flatMap(({ cart }) => cart ? [cart.id] : [])], 'f');
    const animalNumber = highestNumber(animals.map(({ id }) => id), 'a');
    if (featureNumber > (ids['f'] ?? 0)) ids['f'] = featureNumber;
    if (animalNumber > (ids['a'] ?? 0)) ids['a'] = animalNumber;
    const rng = new SeededRandom(0);
    rng.state = s.rngState;
    const restored = new World({
      seed: s.seed,
      theme: s.theme,
      grid,
      ids: new IdSource(ids),
      clock: new SimClock({ dayLengthMs: s.clock.dayLengthMs, startHour: s.clock.startHour }, s.clock.timeMs, s.clock),
      rng,
      zones: s.zones,
      villagers: s.villagers,
      start: s.start,
      treeTarget: s.treeTarget,
      rockTarget: s.rockTarget,
      animals,
      stock,
      nature: s.nature,
      autonomy: s.autonomy,
      notes: s.notes,
      lastPhase: s.lastPhase,
      mapVersion: s.mapVersion,
      expandedFrom: s.expandedFrom,
      weather: s.weather,
      customKinds,
      placeableUsage: s.placeableUsage,
      warnings,
      // Worlds saved before there were modes behaved as creative does.
      mode: isGameMode(s.mode) ? s.mode : 'creative',
      ext: { ...ext, kinds },
    });
    // Nothing is left under construction in a creative world, whatever the save held.
    if (restored.modeValue === 'creative') restored.completeConstructionNow();
    return restored;
  }

  /** Copies a world for deterministic setup, retaining its code-supplied extensions. */
  fork(snapshot: WorldSnapshot = this.snapshot()): World {
    const customs = new Set(this.customKinds().map(({ id }) => id));
    const kinds = { ...this.kinds, features: new Registry('feature', this.kinds.features.all().filter(({ id }) => !customs.has(id))) };
    return World.restore(snapshot, { ...this.extensions, kinds });
  }

  // ---- Time ---------------------------------------------------------------------------------

  /** Advances the world by `deltaMs` of simulated time. */
  step(deltaMs: number): void {
    if (!(deltaMs >= 0) || !Number.isFinite(deltaMs)) throw new Error(`step needs a finite, non-negative duration, got ${deltaMs}.`);
    let remaining = deltaMs;
    while (remaining > 0) {
      const dt = Math.min(remaining, MAX_TICK_MS);
      remaining -= dt;
      this.tick(dt);
    }
  }

  get timeMs(): number {
    return this.clock.timeMs;
  }

  private tick(dt: number): void {
    this.clock.advance(dt);
    const now = this.clock.timeMs;
    for (const v of this.villagerMap.values()) {
      for (const need of NEED_IDS) v.changeNeed(need, (NEED_DRIFT_PER_SECOND[need] * dt) / 1000);
      this.runner.update(v, now);
    }
    this.nature.update(now);
    const change = this.weatherSystem.update(now);
    if (change !== null) this.weatherChanged(change.from, change.to);
    this.animalSystem.update(now, this.villagerMap);
    this.autonomy.update(now);
    this.displaceStranded();
    this.publishDayPhase();
  }

  private publishDayPhase(): void {
    const phase = this.clock.phase;
    if (phase !== this.lastPhase) {
      this.lastPhase = phase;
      this.bus.emit({ type: 'dayPhaseChanged', timeMs: this.clock.timeMs, day: this.clock.day, phase });
      if (phase === 'dawn' || phase === 'dusk') this.note(`${phase === 'dawn' ? 'Dawn' : 'Dusk'} of day ${this.clock.day + 1}`);
    }
  }

  // ---- The single entry point for villager actions ------------------------------------------

  /** Replant when a villager actually fell a tree. Construction clears its own footprint directly. */
  private followUp(villager: Villager, action: ActionDefinition, task: Task): void {
    if (villager.cart !== undefined && gatherMaterial(action.id) !== undefined) {
      const send = (actionId: string): boolean => {
        const intent: Intent = { villagerId: villager.id, actionId, source: task.source };
        return this.validator.validate(intent).ok && this.submitIntent(intent).accepted;
      };
      if (cartAmount(villager.cart) < CART_LIMIT && send(action.id)) return;
      if (send('store')) return;
      parkCart(this.sim, villager);
    }
    if (action.followedBy === undefined || !this.nature.hasRoomForPlanting()) return;
    if (action.id === 'chop_tree' && (task.target.featureId === null || this.grid.featureById(task.target.featureId)?.kind !== 'stump')) return;
    startFollowUp(
      { sim: this.sim, catalog: this.catalog, validator: this.validator, submit: (intent) => this.submitIntent(intent) },
      villager,
      action,
      task,
    );
  }

  /** Validates an intent against the live world and starts it, or explains why not. */
  submitIntent(intent: Intent): IntentResult {
    const validation = this.validator.validate(intent);
    const verdict = validation.ok && intent.actionId === 'plant_sapling' && intent.source === 'autonomy' && !this.nature.hasRoomForPlanting()
      ? { ok: false as const, code: 'precondition' as const, reason: 'the forest is at its starting size or has enough saplings being planted' }
      : validation;
    const timeMs = this.clock.timeMs;
    if (!verdict.ok) {
      this.bus.emit({ type: 'intentRejected', timeMs, villagerId: intent.villagerId, actionId: intent.actionId, source: intent.source, code: verdict.code, reason: verdict.reason });
      return { accepted: false, code: verdict.code, reason: verdict.reason };
    }
    const { villager, action, candidate, path } = verdict.approved;
    const intentId = this.runner.start(verdict.approved, intent.source);
    this.bus.emit({ type: 'intentAccepted', timeMs, intentId, villagerId: villager.id, actionId: action.id, source: intent.source });
    const walk = path.length === 0 ? '' : ` after a ${path.length}-step walk`;
    const on = candidate.target.focus === null && candidate.target.villagerId === null ? '' : `: ${candidate.label}`;
    return { accepted: true, intentId, villagerId: villager.id, actionId: action.id, summary: `${villager.name} will ${action.title.toLowerCase()}${on}${walk}` };
  }

  /**
   * Parses a director reply (`{ "intents": [ { "villager", "action", "target" } ] }`, as described
   * by `describeActions().intentSchema`) and submits each intent with source `director`.
   */
  submitDirectorPlan(plan: unknown): { readonly results: readonly IntentResult[]; readonly placements: readonly PlacementResult[]; readonly errors: readonly string[] } {
    const parsed = parseDirectorPlan(plan);
    // Placements first, so villagers sent to build in the same plan find the sites already there.
    const placements = parsed.placements.map((p) => this.place(p));
    return { results: parsed.intents.map((i) => this.submitIntent(i)), placements, errors: parsed.errors };
  }

  /** Stops a villager's current task. A source may cancel only what it could have replaced. */
  cancelTask(villagerId: string, source: IntentSource): EditResult {
    const v = this.villagerMap.get(villagerId);
    if (v === undefined) return { ok: false, reason: `there is no villager "${villagerId}"` };
    if (v.task === null) return { ok: true };
    if (v.task.source !== source && !mayReplace(source, v.task.source)) return { ok: false, reason: `${v.name}'s task came from ${v.task.source}` };
    this.runner.end(v, 'cancelled', `cancelled by ${source}`);
    return { ok: true };
  }

  /**
   * Marks a villager as doing real agent work for the user (or done with it). While busy, only the
   * user can give it tasks; anything else it was doing stops.
   */
  setVillagerBusy(villagerId: string, busy: boolean, reason = 'working on a task'): void {
    const v = this.villagerMap.get(villagerId);
    if (v === undefined) throw new Error(`There is no villager "${villagerId}".`);
    v.busy = busy ? { reason } : null;
    if (busy && v.task !== null && (v.task.source !== 'user' || v.cart !== undefined || v.task.cartPickup !== undefined)) this.runner.end(v, 'cancelled', `${v.name} was called to work for the user`);
    this.bus.emit({ type: 'villagerBusyChanged', timeMs: this.clock.timeMs, villagerId, busy, reason: busy ? reason : null });
  }

  // ---- Placing things: the single entry point for building ---------------------------------

  /**
   * Places something the user or the director asked for. The request says what and roughly
   * where (`near` a landmark or villager, `at` a tile, `from`/`to`, `around`); the world finds the
   * exact tiles, checks protection, overlap and reachability, and makes construction sites that
   * villagers then supply and build (or, for instant kinds, the thing itself). Scripted life
   * never places; it only builds what was placed.
   */
  place(request: PlacementRequest): PlacementResult {
    const timeMs = this.clock.timeMs;
    if (request.source !== 'user' && request.source !== 'director') {
      return this.rejectPlacement(request, 'bad_request', 'only the user and the director may place things');
    }
    const forbidden = this.placementRefusal(request);
    if (forbidden !== null) return this.rejectPlacement(request, 'bad_request', forbidden);
    const outcome = this.planner.plan(request);
    if (!outcome.ok) return this.rejectPlacement(request, outcome.code, outcome.reason);
    const plan = outcome.plan;
    if (plan.tiles.some(this.grid.cartOccupies)) return this.rejectPlacement(request, 'bad_request', 'a cart is passing through');
    // In creative the user's placements stand at once and cost nothing; the director's always make sites.
    const immediate = request.source === 'user' && this.modeValue === 'creative';
    const { placementId, siteIds } = this.construction.commit(plan, request.source, immediate);
    // The director's sites are finished at once too, once the placement is announced (below).
    const directorBuiltAtOnce = request.source === 'director' && this.modeValue === 'creative' && siteIds.length > 0;

    const cost = immediate || directorBuiltAtOnce ? {} : plan.cost;
    const planSummary = immediate || directorBuiltAtOnce ? plan.summary.replace(/; needs .*$/, '; appears at once') : plan.summary;
    const summary = `${request.source === 'user' ? 'You' : 'The director'} placed ${planSummary}`;
    this.bus.emit({ type: 'placementAccepted', timeMs, placementId, placeable: plan.placeable, source: request.source, siteIds, tiles: plan.tiles, cost, summary });
    this.note(`${request.source === 'user' ? 'User' : 'Director'} placed ${this.placeables.get(plan.placeable)?.title.toLowerCase() ?? plan.placeable} at ${formatPoint(plan.tiles[0] ?? { x: 0, y: 0 })}`);
    // The same completion path as a villager's last hammer blow, so its events fire the same way.
    if (directorBuiltAtOnce) this.completeConstructionNow(placementId);
    this.displaceStranded();
    return { accepted: true, placementId, placeable: plan.placeable, siteIds, summary: planSummary, advice: plan.advice, tiles: plan.tiles, cost };
  }

  // ---- The game mode: survival builds through villagers, creative places freely ---------------

  /** The world's game mode. */
  get mode(): GameMode {
    return this.modeValue;
  }

  /** Switches the game mode at once. Entering Survival releases weather and time holds. */
  setMode(mode: GameMode): void {
    if (mode === this.modeValue) return;
    this.modeValue = mode;
    if (mode === 'survival') {
      this.releaseWeather();
      this.chooseTimeOfDay('automatic');
    }
    this.bus.emit({ type: 'gameModeChanged', timeMs: this.clock.timeMs, mode });
    this.note(`Switched to ${mode === 'survival' ? 'Survival' : 'Creative'}`);
    // Whatever was still being built is finished the moment Creative begins.
    if (mode === 'creative') this.completeConstructionNow();
  }

  /** Wood and stone the village has: in storehouses plus in villagers' arms, not what sites already hold. */
  resources(): ResourceCounts {
    const villagers = [...this.villagerMap.values()];
    const loads = [...this.grid.allFeatures(), ...villagers.flatMap((v) => v.cart ? [v.cart] : [])].flatMap((f) => f.cartLoad ? [f.cartLoad] : []);
    return countResources((item) => this.stockpile.total(item), [...villagers.map((v) => v.inventory), ...loads]);
  }

  /** What each site still needs, with a reason when the village cannot supply it. */
  siteStatuses(): Map<string, string> {
    const out = new Map<string, string>();
    const sites = this.construction.openSites();
    if (sites.length === 0) return out;
    const held: Record<string, number> = { ...this.resources() };
    const sources = materialSources(this.sim);
    for (const f of sites) {
      const reason = siteBlockedReason(this.sim, f, held, sources);
      const missing = Object.entries(this.construction.missing(f));
      if (reason !== null) out.set(f.id, reason);
      else if (missing.length > 0) out.set(f.id, `needs ${missing.map(([item, amount]) => `${amount} ${item}`).join(' and ')}`);
    }
    return out;
  }

  /** What a site still needs, or null when it has its materials. */
  siteStatus(featureId: string): string | null {
    return this.siteStatuses().get(featureId) ?? null;
  }

  private placementRefusal(request: PlacementRequest): string | null {
    return request.source === 'user' && this.modeValue === 'survival' && this.placeables.get(request.placeable)?.category === 'animals'
      ? 'in Survival animals cannot be placed by hand; that is for Creative'
      : null;
  }

  /** Works out a placement without building anything: which tiles, what cost, or why not. */
  previewPlacement(request: PlacementRequest): PlacementPreview {
    const forbidden = this.placementRefusal(request);
    if (forbidden !== null) return { ok: false, code: 'bad_request', reason: forbidden };
    const outcome = this.planner.plan(request);
    if (!outcome.ok) return outcome;
    const p: PlacementPlan = outcome.plan;
    if (p.tiles.some(this.grid.cartOccupies)) return { ok: false, code: 'bad_request', reason: 'a cart is passing through' };
    const spillway = p.pieces.find((piece) => piece.dam?.spillway);
    const dam = spillway?.dam === undefined ? undefined : { axis: spillway.dam.axis, spillway: { x: spillway.x, y: spillway.y } };
    return { ok: true, placeable: p.placeable, tiles: p.tiles, tileKinds: p.tileKinds, ...(dam === undefined ? {} : { dam }), pieces: p.pieces.filter((piece) => !piece.absorbed).length, cost: p.cost, workMs: p.workMs, summary: p.summary, advice: p.advice };
  }

  /**
   * Cancels construction: a placement id cancels all its open sites, a feature id one site.
   * The director may cancel only what the user did not place. Delivered materials go back to the
   * nearest villagers with room.
   */
  cancelPlacement(id: string, source: PlacementSource): EditResult {
    const single = this.grid.featureById(id);
    const sites = single?.site !== undefined ? [single] : this.construction.openSites().filter((f) => f.site?.placementId === id);
    if (sites.length === 0) return { ok: false, reason: `there is no construction site or placement "${id}"` };
    const refused = sites.find((f) => !this.construction.mayCancel(f, source));
    if (refused !== undefined) return { ok: false, reason: `the site at ${formatPoint(refused)} was placed by the user; only the user may cancel it` };
    for (const f of sites) {
      if (this.grid.featureById(f.id) === undefined) continue;
      this.endTasksOn(f.id, 'the construction was cancelled');
      this.construction.cancel(f, source, `cancelled by ${source}`);
    }
    return { ok: true };
  }

  /** Completes sites from the editor in Creative, returning the number completed. */
  finishUserConstruction(placementId?: string): { readonly ok: true; readonly count: number } | { readonly ok: false; readonly reason: string } {
    if (this.modeValue === 'survival') return { ok: false, reason: 'In Survival the villagers build; switch to Creative to complete building at once.' };
    const count = this.completeConstructionNow(placementId);
    return count === 0 ? { ok: false, reason: 'There is nothing being built.' } : { ok: true, count };
  }

  /** Completes open construction at once, by the path a villager's last delivery or hammer blow takes; optionally limited to one placement. Returns how many sites were finished. */
  completeConstructionNow(placementId?: string): number {
    const sites = this.construction.openSites().filter((f) => placementId === undefined || f.site?.placementId === placementId);
    for (const f of sites) {
      this.endTasksOn(f.id, 'it was finished at once');
      this.construction.complete(f);
    }
    this.displaceStranded();
    return sites.length;
  }

  /** The placeable catalogue for an LLM (customs capped), with a JSON Schema for a placement. */
  describePlaceables(): PlaceableDescription {
    return new PlaceableDescriber(this.placeables).describe({
      maxCustom: MAX_CUSTOM_LISTED,
      landmarkIds: this.landmarkIndex.all().map((l) => l.id),
      villagerIds: [...this.villagerMap.keys()],
      width: this.grid.width,
      height: this.grid.height,
    });
  }

  /** Open construction sites, as copies. */
  sites(): FeatureView[] {
    return this.construction.openSites().map(copyFeature);
  }

  private chooseTimeOfDay(choice: DayPhase | 'automatic'): void {
    const before = this.clock.heldPhase;
    const held = choice === 'automatic' ? undefined : choice;
    if (held === before) return;
    if (held === undefined) this.clock.releasePhase();
    else this.clock.holdPhase(held);
    this.publishDayPhase();
    this.bus.emit({ type: 'dayPhaseHoldChanged', timeMs: this.clock.timeMs, held: held !== undefined });
  }

  // ---- Weather -------------------------------------------------------------------------------

  get weather(): WeatherState & { readonly effects: (typeof WEATHER_EFFECTS)[WeatherKind] } {
    return { ...this.weatherSystem.state, effects: this.weatherSystem.effects };
  }

  /** Sets the weather for a while (the user's or a debug control); the seeded draw resumes after. */
  setWeather(kind: WeatherKind, durationMs = 5 * 60_000): EditResult {
    if (!isWeatherKind(kind)) return { ok: false, reason: `unknown weather "${String(kind)}"` };
    const wasHeld = this.weatherSystem.held !== null;
    const change = this.weatherSystem.set(kind, this.clock.timeMs, durationMs);
    if (change.from !== change.to) this.weatherChanged(change.from, change.to);
    else this.bus.emit({ type: 'weatherChanged', timeMs: this.clock.timeMs, from: change.from, to: change.to, untilMs: this.weatherSystem.state.untilMs });
    // A timed setting ends a hold, and whoever shows the hold is told.
    if (wasHeld) this.bus.emit({ type: 'weatherHoldChanged', timeMs: this.clock.timeMs, held: false, kind });
    return { ok: true };
  }

  /** Holds the weather on `kind`: it changes now if it must, and then not by itself until released. */
  private holdWeather(kind: WeatherKind): void {
    const now = this.clock.timeMs;
    const change = this.weatherSystem.hold(kind, now);
    // The same change the natural path makes, so everything that reacts to weather still does.
    if (change.from !== change.to) this.weatherChanged(change.from, change.to);
    else this.bus.emit({ type: 'weatherChanged', timeMs: now, from: change.from, to: change.to, untilMs: this.weatherSystem.state.untilMs });
    this.bus.emit({ type: 'weatherHoldChanged', timeMs: now, held: true, kind });
  }

  private releaseWeather(): void {
    if (this.weatherSystem.held === null) return;
    this.weatherSystem.release(this.clock.timeMs);
    this.bus.emit({ type: 'weatherHoldChanged', timeMs: this.clock.timeMs, held: false, kind: this.weatherSystem.kind });
  }

  private weatherChanged(from: WeatherKind, to: WeatherKind): void {
    const now = this.clock.timeMs;
    this.bus.emit({ type: 'weatherChanged', timeMs: now, from, to, untilMs: this.weatherSystem.state.untilMs });
    if (to !== 'cloudy' || from === 'storm') this.note(to === 'clear' ? 'The sky cleared' : `${to.charAt(0).toUpperCase()}${to.slice(1)} set in`);
    const effects = WEATHER_EFFECTS[to];
    for (const v of this.villagerMap.values()) {
      const task = v.task;
      if (!effects.firesAllowed && task?.actionId === 'campfire') this.runner.end(v, 'failed', `the ${to} put the fire out`);
    }
    if (!effects.seekShelter) return;
    // A storm sends everyone without a task from the user to shelter; real work and the user's hand are left alone.
    for (const v of this.villagerMap.values()) {
      if (v.lock !== null || v.task?.source === 'user' || v.task?.actionId === 'shelter') continue;
      if (v.task !== null) this.runner.end(v, 'cancelled', `${v.name} ran for shelter from the storm`);
      this.submitIntent({ villagerId: v.id, actionId: 'shelter', source: 'autonomy' });
    }
  }

  // ---- Custom kinds: the user's own placeable things ---------------------------------------

  /**
   * Registers a custom placeable kind (pure data) or updates one already registered. An update
   * changes existing features in place when the new footprint still fits where each stands, and
   * is refused otherwise.
   */
  registerCustomKind(def: CustomKindDefinition): EditResult {
    const problems = validateCustomKind(def, this.kinds.items);
    if (problems.length > 0) return { ok: false, reason: `that custom kind is not valid: ${problems.join('; ')}` };
    const existing = this.placeables.customDefinition(def.id) !== undefined ? this.instancesOf(def.id) : [];
    for (const f of existing) {
      const fits = this.grid.fits(f.x, f.y, def.footprint.w, def.footprint.h, f) && !this.wetUnder(f.x, f.y, def.footprint.w, def.footprint.h);
      if (!fits) return { ok: false, reason: `the ${def.title} at ${formatPoint(f)} would no longer fit a ${def.footprint.w} by ${def.footprint.h} footprint; move or remove it first` };
    }
    const change = this.placeables.putCustom(def);
    for (const f of existing) {
      if (f.w === def.footprint.w && f.h === def.footprint.h) continue;
      const before = copyFeature(f);
      this.grid.removeFeature(f);
      f.w = def.footprint.w;
      f.h = def.footprint.h;
      this.grid.addFeature(f);
      this.bus.emit({ type: 'featureChanged', timeMs: this.clock.timeMs, x: f.x, y: f.y, before, after: copyFeature(f), by: 'user' });
    }
    this.bus.emit({ type: 'customKindChanged', timeMs: this.clock.timeMs, kindId: def.id, change });
    this.displaceStranded();
    return { ok: true };
  }

  /** Removes a custom kind. Refused while any are on the map, unless `removeExisting` removes them too. */
  unregisterCustomKind(id: string, options: { readonly removeExisting?: boolean } = {}): EditResult {
    if (this.placeables.customDefinition(id) === undefined) return { ok: false, reason: `there is no custom kind "${id}"` };
    const existing = this.instancesOf(id);
    if (existing.length > 0 && options.removeExisting !== true) {
      return { ok: false, reason: `${existing.length} of them are on the map (first at ${formatPoint(existing[0] as Feature)}); remove them first or ask to remove them with it` };
    }
    for (const f of existing) {
      this.endTasksOn(f.id, 'it was removed');
      if (f.site !== undefined) this.construction.cancel(f, 'user', 'its kind was removed');
      else this.editor.changeFeature(f, null, 'user');
    }
    this.placeables.removeCustom(id);
    this.bus.emit({ type: 'customKindChanged', timeMs: this.clock.timeMs, kindId: id, change: 'unregistered' });
    return { ok: true };
  }

  customKinds(): readonly CustomKindDefinition[] {
    return this.placeables.customDefinitions();
  }

  /** What a restore had to change to load (unknown kinds kept as placeholders, and so on). */
  restoreReport(): readonly string[] {
    return this.restoreWarnings;
  }

  /** Features of a kind, and sites that will become it. */
  private instancesOf(kindId: string): Feature[] {
    return this.grid.allFeatures().filter((f) => f.kind === kindId || (f.site !== undefined && 'feature' in f.site.becomes && f.site.becomes.feature === kindId));
  }

  private wetUnder(x: number, y: number, w: number, h: number): boolean {
    for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) if (this.grid.inBounds(x + dx, y + dy) && this.grid.waterAt(x + dx, y + dy) > 0) return true;
    return false;
  }

  /**
   * Why the ground of this tile may not be painted, or null: water, a road or something built
   * stands over it. Natural features (trees, flowers) do not count; they stay on repainted ground.
   */
  private repaintProblem(x: number, y: number): string | null {
    if (this.grid.waterAt(x, y) > 0) return 'the ground under water cannot be repainted';
    if (this.grid.groundAt(x, y) === 'road') return 'the ground under a road cannot be repainted';
    const feature = this.grid.featureAt(x, y);
    const kind = feature === undefined ? undefined : this.kinds.features.get(feature.kind);
    if (kind !== undefined && kind.tags.some((tag) => BUILT_TAGS.includes(tag))) return `the ground under a ${kind.label} cannot be repainted`;
    return null;
  }

  /** Whether every tile of the footprint holds water. */
  private allWet(x: number, y: number, w: number, h: number): boolean {
    for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) if (!this.grid.inBounds(x + dx, y + dy) || this.grid.waterAt(x + dx, y + dy) === 0) return false;
    return true;
  }

  private rejectPlacement(request: PlacementRequest, code: PlacementRejection, reason: string): PlacementResult {
    this.bus.emit({ type: 'placementRejected', timeMs: this.clock.timeMs, placeable: request.placeable, source: request.source, code, reason });
    return { accepted: false, code, reason };
  }

  /** Ends the tasks of everyone working on a feature that is going away or moving. */
  private endTasksOn(featureId: string, reason: string): void {
    for (const v of this.villagerMap.values()) if (v.task?.target.featureId === featureId) this.runner.end(v, 'failed', reason);
  }

  /**
   * Water rose, a building went up, or a feature was dropped where someone stood: moves each
   * villager standing where nobody can stand to the nearest tile they can, searching outwards ring
   * by ring in a fixed order so the result never depends on anything but the map.
   */
  private displaceStranded(): void {
    for (const v of this.villagerMap.values()) {
      if (v.held || this.sim.walk.isWalkable(v.x, v.y)) continue;
      const to = this.nearestWalkable(v.position);
      if (to === null) continue;
      const from = v.position;
      if (v.cart !== undefined) this.runner.end(v, 'failed', 'the path was blocked');
      v.movement = null;
      v.x = to.x;
      v.y = to.y;
      const reason = this.grid.waterAt(from.x, from.y) > 0 ? 'the water rose' : 'something now stands there';
      this.bus.emit({ type: 'villagerDisplaced', timeMs: this.clock.timeMs, villagerId: v.id, from, to, reason });
    }
    this.animalSystem.displaceStranded();
  }

  private nearestWalkable(p: Point): Point | null {
    const limit = Math.max(this.grid.width, this.grid.height);
    for (let r = 1; r < limit; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (this.sim.walk.isWalkable(p.x + dx, p.y + dy)) return { x: p.x + dx, y: p.y + dy };
        }
      }
    }
    return null;
  }

  // ---- The user's hand: pick up, put down, let go ------------------------------------------

  /**
   * The user picks a villager up. Its task is cancelled and it stops where it is; until it is
   * released, nobody (the user's own intents included) can give it a task. Holding is not saved.
   */
  holdVillager(villagerId: string): EditResult {
    const v = this.villagerMap.get(villagerId);
    if (v === undefined) return { ok: false, reason: `there is no villager "${villagerId}"` };
    if (v.held) return { ok: true };
    if (v.task !== null) this.runner.end(v, 'cancelled', `${v.name} was picked up by the user`);
    v.held = true;
    this.bus.emit({ type: 'villagerHeld', timeMs: this.clock.timeMs, villagerId, held: true, at: v.position });
    return { ok: true };
  }

  /**
   * Puts a held villager down on a tile. The tile must be on the map, walkable, dry and not
   * already stood on. Its walk is cleared, so it starts afresh from the new tile.
   */
  placeVillager(villagerId: string, x: number, y: number): PlaceResult {
    const v = this.villagerMap.get(villagerId);
    if (v === undefined) return { ok: false, reason: `there is no villager "${villagerId}"` };
    if (!v.held) return { ok: false, reason: `${v.name} has to be picked up first` };
    const why = this.whyNotPlaceable(v, x, y);
    if (why !== null) return { ok: false, reason: why };
    const from = v.position;
    v.movement = null;
    v.x = x;
    v.y = y;
    const nearby = this.villagersNear({ x, y }, v.id);
    this.bus.emit({ type: 'villagerPlaced', timeMs: this.clock.timeMs, villagerId, from, at: { x, y }, nearby });
    return { ok: true, at: { x, y }, nearby };
  }

  /** The user lets go. Village life (or the director) may give it tasks again. */
  releaseVillager(villagerId: string): EditResult {
    const v = this.villagerMap.get(villagerId);
    if (v === undefined) return { ok: false, reason: `there is no villager "${villagerId}"` };
    if (!v.held) return { ok: true };
    v.held = false;
    this.bus.emit({ type: 'villagerHeld', timeMs: this.clock.timeMs, villagerId, held: false, at: v.position });
    return { ok: true };
  }

  /**
   * The nearest tile within `radius` where the villager could be put down, searching outwards
   * ring by ring in a fixed order; null when there is none.
   */
  placeableNear(villagerId: string, x: number, y: number, radius: number): Point | null {
    const v = this.villagerMap.get(villagerId);
    if (v === undefined) return null;
    for (let r = 0; r <= radius; r++) {
      let best: Point | null = null;
      let bestD = Infinity;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const d = dx * dx + dy * dy;
          if (d < bestD && this.whyNotPlaceable(v, x + dx, y + dy) === null) {
            best = { x: x + dx, y: y + dy };
            bestD = d;
          }
        }
      }
      if (best !== null) return best;
    }
    return null;
  }

  /** Renames a villager; the digest and the director see the new name from now on. */
  renameVillager(villagerId: string, name: string): EditResult {
    const v = this.villagerMap.get(villagerId);
    if (v === undefined) return { ok: false, reason: `there is no villager "${villagerId}"` };
    const clean = name.trim().replace(/\s+/g, ' ');
    if (clean === '') return { ok: false, reason: 'a name needs some text' };
    if (clean.length > MAX_NAME_LENGTH) return { ok: false, reason: `a name may be at most ${MAX_NAME_LENGTH} characters` };
    if (clean === v.name) return { ok: true };
    v.name = clean;
    this.bus.emit({ type: 'villagerRenamed', timeMs: this.clock.timeMs, villagerId, name: clean });
    return { ok: true };
  }

  private whyNotPlaceable(v: Villager, x: number, y: number): string | null {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !this.grid.inBounds(x, y)) return `tile ${x},${y} is off the map`;
    if (!this.sim.walk.isWalkable(x, y)) return `${v.name} cannot stand on ${x},${y}`;
    if (this.grid.waterAt(x, y) > 0) return `${x},${y} is under water`;
    for (const other of this.villagerMap.values()) {
      if (other !== v && other.x === x && other.y === y) return `${other.name} is already standing on ${x},${y}`;
    }
    return null;
  }

  /** Other villagers within `NEARBY_TILES` of a point, nearest first (ties by id, so it is deterministic). */
  private villagersNear(p: Point, except: string): string[] {
    return [...this.villagerMap.values()]
      .filter((o) => o.id !== except && Math.max(Math.abs(o.x - p.x), Math.abs(o.y - p.y)) <= NEARBY_TILES)
      .map((o) => ({ id: o.id, d: (o.x - p.x) ** 2 + (o.y - p.y) ** 2 }))
      .sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((o) => o.id);
  }

  addVillager(id: string, name: string, at?: Point): VillagerView {
    if (this.villagerMap.has(id)) throw new Error(`Villager ${id} already exists.`);
    const spot = at ?? this.freeSpotNear(this.start);
    const v = Villager.create(id, name, spot);
    this.villagerMap.set(id, v);
    this.bus.emit({ type: 'villagerAdded', timeMs: this.clock.timeMs, villagerId: id, name, at: spot });
    return v.view(this.clock.timeMs, this.activityOf(v));
  }

  removeVillager(id: string): boolean {
    const v = this.villagerMap.get(id);
    if (v === undefined) return false;
    this.runner.end(v, 'cancelled', `${v.name} left the village`);
    for (const other of this.villagerMap.values()) if (other.task?.target.villagerId === id) this.runner.end(other, 'cancelled', `${v.name} left the village`);
    this.villagerMap.delete(id);
    this.bus.emit({ type: 'villagerRemoved', timeMs: this.clock.timeMs, villagerId: id });
    return true;
  }

  /** The first name from the theme's list that nobody here has; past the list, "Mia 2" and so on. */
  nextVillagerName(): string {
    const taken = new Set([...this.villagerMap.values()].map((v) => v.name.toLowerCase()));
    const names = this.theme.villagerNames.length > 0 ? this.theme.villagerNames : ['Villager'];
    for (let round = 1; ; round++) {
      for (const base of names) {
        const name = round === 1 ? base : `${base} ${round}`;
        if (!taken.has(name.toLowerCase())) return name;
      }
    }
  }

  /**
   * Someone new moves into the village, checked first: at most `MAX_VILLAGERS` live here, the id
   * must be new and path-safe, and the name (the next unused one when left out) must be usable.
   * They stand on a free walkable tile near the village's starting point.
   */
  addInhabitant(request: { readonly id: string; readonly name?: string }): AddInhabitantResult {
    if (this.villagerMap.size >= MAX_VILLAGERS) return { ok: false, reason: `the village is full: at most ${MAX_VILLAGERS} villagers live here` };
    if (!VILLAGER_ID.test(request.id)) return { ok: false, reason: `"${request.id}" is not a usable villager id` };
    if (this.villagerMap.has(request.id)) return { ok: false, reason: `a villager with the id "${request.id}" already lives here` };
    const name = (request.name ?? this.nextVillagerName()).trim().replace(/\s+/g, ' ');
    if (name === '') return { ok: false, reason: 'a name needs some text' };
    if (name.length > MAX_NAME_LENGTH) return { ok: false, reason: `a name may be at most ${MAX_NAME_LENGTH} characters` };
    const spot = this.openSpotNear(this.start);
    if (spot === null) return { ok: false, reason: 'there is no free tile near the village to stand on' };
    const v = Villager.create(request.id, name, spot);
    this.villagerMap.set(request.id, v);
    this.bus.emit({ type: 'villagerAdded', timeMs: this.clock.timeMs, villagerId: request.id, name, at: spot });
    return { ok: true, villager: v.view(this.clock.timeMs, this.activityOf(v)) };
  }

  // ---- Animals -------------------------------------------------------------------------------

  /**
   * Takes an animal out of the world. (Adding one goes through `place`, with the species as the
   * placeable, so it is checked and counted like everything else that is placed.)
   */
  removeAnimal(id: string): boolean {
    return this.animalSystem.remove(id);
  }

  /** Every animal, in the order they were added. */
  animals(): AnimalView[] {
    return this.animalSystem.list();
  }

  animal(id: string): AnimalView | undefined {
    return this.animalSystem.get(id);
  }

  /** The user picks an animal up. It stops where it is and does nothing until released. Holding is not saved. */
  holdAnimal(id: string): EditResult {
    return this.animalSystem.hold(id);
  }

  /** Puts a held animal down on a tile it may stand on (water too, for a swimmer). The tile becomes its home. */
  placeAnimal(id: string, x: number, y: number): AnimalPlaceResult {
    return this.animalSystem.place(id, x, y);
  }

  /** The user lets go; the animal carries on from where it was put down. */
  releaseAnimal(id: string): EditResult {
    return this.animalSystem.release(id);
  }

  // ---- Storehouses ---------------------------------------------------------------------------

  /** Finished storehouses and what each holds. */
  storehouses(): { readonly id: string; readonly at: Point; readonly stock: Readonly<Record<string, number>> }[] {
    return this.stockpile.summary();
  }

  // ---- Direct user edits --------------------------------------------------------------------

  /** Applies a change the user makes by hand. Whatever it touches becomes the user's, protected from everyone else. */
  applyUserEdit(edit: UserEdit): EditResult {
    const plan = this.planEdit(edit);
    if (!plan.ok) return { ok: false, reason: plan.reason };
    plan.apply();
    return { ok: true };
  }

  /**
   * Whether `applyUserEdit` would accept the edit, and if not why, with the very same reason, and
   * without changing anything. The check is the one the real edit runs, not a copy of it.
   */
  previewUserEdit(edit: UserEdit): EditResult {
    const plan = this.planEdit(edit);
    return plan.ok ? { ok: true } : { ok: false, reason: plan.reason };
  }

  /** Checks an edit against the live world and, if allowed, returns the change to make. Changes nothing itself. */
  private planEdit(edit: UserEdit): EditPlan {
    const inBounds = (x: number, y: number): boolean => Number.isInteger(x) && Number.isInteger(y) && this.grid.inBounds(x, y);
    const refuse = (reason: string): EditPlan => ({ ok: false, reason });
    const allow = (apply: () => void): EditPlan => ({ ok: true, apply });
    const forbidden = this.modeValue === 'survival' ? this.survivalRefusal(edit) : null;
    if (forbidden !== null) return refuse(forbidden);
    switch (edit.type) {
      case 'placeFeature': {
        if (!inBounds(edit.x, edit.y)) return refuse(`tile ${edit.x},${edit.y} is off the map`);
        const kind = this.kinds.features.get(edit.kind);
        if (kind === undefined || kind.id === 'construction_site') return refuse(`unknown feature kind "${edit.kind}"`);
        if (edit.variant !== undefined && !isFeatureVariant(edit.variant)) return refuse(`a variant must be a whole number from 0 to ${FEATURE_VARIANT_LIMIT - 1}, not ${String(edit.variant)}`);
        const { w, h } = footprintOf(kind);
        if (!this.grid.inBounds(edit.x + w - 1, edit.y + h - 1)) return refuse(`a ${w} by ${h} ${kind.label} at ${edit.x},${edit.y} runs off the map`);
        for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) {
          if (this.grid.cartOccupies({ x: edit.x + dx, y: edit.y + dy })) return refuse('a cart is passing through');
        }
        const wet = this.waterProblem(kind, edit.x, edit.y, w, h);
        if (wet !== null) return refuse(wet);
        return allow(() => {
          // The user's hand wins: whatever was under the footprint makes way.
          for (let dy = 0; dy < h; dy++) {
            for (let dx = 0; dx < w; dx++) {
              const existing = this.grid.featureAt(edit.x + dx, edit.y + dy);
              if (existing !== undefined) this.removeByUser(existing);
            }
          }
          this.editor.placeFeature(edit.x, edit.y, edit.kind, 'user', edit.variant !== undefined ? { variant: edit.variant } : {});
          this.displaceStranded();
        });
      }
      case 'removeFeature': {
        if (!inBounds(edit.x, edit.y)) return refuse(`tile ${edit.x},${edit.y} is off the map`);
        const f = this.grid.featureAt(edit.x, edit.y);
        if (f === undefined) return refuse(`nothing to remove at ${edit.x},${edit.y}`);
        return allow(() => {
          this.removeByUser(f);
          this.grid.markUserTile(edit.x, edit.y, true);
        });
      }
      case 'restoreDam': {
        if (!inBounds(edit.x, edit.y)) return refuse(`tile ${edit.x},${edit.y} is off the map`);
        const feature = this.grid.featureAt(edit.x, edit.y);
        if (feature?.id !== edit.id || feature.kind !== 'dam') return refuse('the dam tile has changed');
        if (feature.pendingDam === undefined && feature.dam?.group === edit.dam.group) return allow(() => undefined);
        if ((feature.pendingDam?.group ?? feature.dam?.group) !== edit.group) return refuse('the dam tile has changed');
        return allow(() => this.editor.restoreDam(feature, edit.dam));
      }
      case 'moveFeature':
        return this.planMove(edit.from, edit.to);
      case 'removeAnimal':
        if (this.animalSystem.get(edit.id) === undefined) return refuse(`there is no animal "${edit.id}"`);
        return allow(() => {
          this.animalSystem.remove(edit.id);
        });
      case 'setGround': {
        if (!inBounds(edit.x, edit.y)) return refuse(`tile ${edit.x},${edit.y} is off the map`);
        if (!this.kinds.ground.has(edit.ground)) return refuse(`unknown ground kind "${edit.ground}"`);
        const problem = this.repaintProblem(edit.x, edit.y);
        if (problem !== null) return refuse(problem);
        // Painting what is already there changes nothing and says nothing.
        if (this.grid.groundAt(edit.x, edit.y) === edit.ground) return allow(() => undefined);
        return allow(() => this.editor.setGround(edit.x, edit.y, edit.ground, 'user'));
      }
      case 'restoreGround':
        if (!inBounds(edit.x, edit.y)) return refuse(`tile ${edit.x},${edit.y} is off the map`);
        if (!this.kinds.ground.has(edit.ground)) return refuse(`unknown ground kind "${edit.ground}"`);
        return allow(() => this.editor.setGround(edit.x, edit.y, edit.ground, 'user'));
      case 'setElevation':
        if (!inBounds(edit.x, edit.y)) return refuse(`tile ${edit.x},${edit.y} is off the map`);
        return allow(() => this.editor.setElevation(edit.x, edit.y, edit.elevation, 'user'));
      case 'setTimeOfDay': {
        const { choice } = edit;
        if (choice !== 'automatic' && !isDayPhase(choice)) return refuse(`unknown time of day "${String(choice)}"`);
        return allow(() => this.chooseTimeOfDay(choice));
      }
      case 'holdWeather': {
        if (!isWeatherKind(edit.weather)) return refuse(`unknown weather "${String(edit.weather)}"`);
        const kind = edit.weather;
        return allow(() => this.holdWeather(kind));
      }
      case 'releaseWeather':
        return allow(() => this.releaseWeather());
      case 'protectZone':
        if (this.protection.zones().some((z) => z.id === edit.id)) return refuse(`zone ${edit.id} already exists`);
        return allow(() => {
          this.protection.addZone({ id: edit.id, label: edit.label, rect: normalizeRect(edit.rect) });
          this.bus.emit({ type: 'zoneChanged', timeMs: this.clock.timeMs, zoneId: edit.id, protectedNow: true });
        });
      case 'unprotectZone':
        if (!this.protection.zones().some((z) => z.id === edit.id)) return refuse(`there is no zone ${edit.id}`);
        return allow(() => {
          this.protection.removeZone(edit.id);
          this.bus.emit({ type: 'zoneChanged', timeMs: this.clock.timeMs, zoneId: edit.id, protectedNow: false });
        });
    }
  }

  /**
   * Why survival forbids an edit, or null. Buildings are placed as sites (through `place`), and
   * built things may be demolished or moved; but natural things, the ground and the weather are
   * not the user's to change by hand.
   */
  private survivalRefusal(edit: UserEdit): string | null {
    const natural = (x: number, y: number): FeatureKind | null => {
      const f = this.grid.inBounds(x, y) ? this.grid.featureAt(x, y) : undefined;
      const kind = f === undefined ? undefined : this.kinds.features.get(f.kind);
      return kind !== undefined && !kind.tags.some((tag) => BUILT_TAGS.includes(tag)) ? kind : null;
    };
    switch (edit.type) {
      case 'placeFeature': {
        const kind = this.kinds.features.get(edit.kind);
        if (kind === undefined) return null;
        return kind.tags.some((tag) => BUILT_TAGS.includes(tag))
          ? `in Survival a ${kind.label} is built by villagers: place it as a construction site`
          : `in Survival a ${kind.label} cannot be placed by hand; that is for Creative`;
      }
      case 'removeFeature': {
        const kind = natural(edit.x, edit.y);
        return kind === null ? null : `in Survival a ${kind.label} cannot be removed by hand; villagers chop and dig what nature grows`;
      }
      case 'moveFeature': {
        const kind = natural(edit.from.x, edit.from.y);
        return kind === null ? null : `in Survival a ${kind.label} cannot be moved by hand`;
      }
      case 'removeAnimal':
        return 'in Survival animals cannot be removed by hand; that is for Creative';
      case 'setGround':
        return 'in Survival the ground cannot be painted; that is for Creative';
      case 'restoreGround':
        if (!this.grid.inBounds(edit.x, edit.y) || ['road', 'tilled_soil'].includes(this.grid.groundAt(edit.x, edit.y))) return null;
        return 'in Survival the ground cannot be painted; that is for Creative';
      case 'setElevation':
        return 'in Survival the land cannot be raised or lowered; that is for Creative';
      case 'setTimeOfDay':
        return 'in Survival the day passes by itself. Switch to Creative to choose it.';
      case 'holdWeather':
        return 'in Survival the weather cannot be chosen; it changes by itself';
      default:
        return null;
    }
  }

  /** Removes a feature with the user's authority: a site is cancelled (materials returned), anything else cleared. */
  private removeByUser(f: Feature): void {
    this.endTasksOn(f.id, 'the user removed it');
    if (this.grid.featureById(f.id) === undefined) return;
    if (f.site !== undefined) this.construction.cancel(f, 'user', 'removed by the user');
    else this.editor.changeFeature(f, null, 'user');
  }

  /** Why a kind with this footprint may not stand at (x, y) as far as water goes, or null. */
  private waterProblem(kind: FeatureKind, x: number, y: number, w: number, h: number): string | null {
    if (!kind.placeableOnWater && kind.crossesWater !== true && this.wetUnder(x, y, w, h)) return `a ${kind.label} cannot stand in water`;
    if (kind.requiresWater === true && !this.allWet(x, y, w, h)) return `a ${kind.label} can only be put on water, and ${formatPoint({ x, y })} is not all water`;
    return null;
  }

  private planMove(from: Point, to: Point): EditPlan {
    const ok = (p: Point): boolean => Number.isInteger(p.x) && Number.isInteger(p.y) && this.grid.inBounds(p.x, p.y);
    const refuse = (reason: string): EditPlan => ({ ok: false, reason });
    if (!ok(from)) return refuse(`tile ${from.x},${from.y} is off the map`);
    const f = this.grid.featureAt(from.x, from.y);
    if (f === undefined) return refuse(`there is nothing to move at ${from.x},${from.y}`);
    if (!ok(to) || !this.grid.inBounds(to.x + f.w - 1, to.y + f.h - 1)) return refuse(`the ${f.w} by ${f.h} footprint does not fit on the map at ${to.x},${to.y}`);
    if (to.x === f.x && to.y === f.y) return { ok: true, apply: () => undefined };
    if (!this.grid.fits(to.x, to.y, f.w, f.h, f)) {
      const other = this.firstOtherFeature(to, f);
      return refuse(`${other === undefined ? 'something' : `a ${this.kinds.features.get(other.kind)?.label ?? other.kind}`} is in the way at ${to.x},${to.y}`);
    }
    const kind = this.kinds.features.require(f.kind);
    const wet = this.waterProblem(kind, to.x, to.y, f.w, f.h);
    if (wet !== null) return refuse(wet);
    return {
      ok: true,
      apply: () => {
        this.endTasksOn(f.id, `the ${kind.label} was moved`);
        if (this.grid.featureById(f.id) !== undefined) this.editor.moveFeature(f, to.x, to.y, 'user');
        this.displaceStranded();
      },
    };
  }

  private firstOtherFeature(at: Point, self: Feature): Feature | undefined {
    for (let dy = 0; dy < self.h; dy++) {
      for (let dx = 0; dx < self.w; dx++) {
        const g = this.grid.featureAt(at.x + dx, at.y + dy);
        if (g !== undefined && g !== self) return g;
      }
    }
    return undefined;
  }

  // ---- Reading ------------------------------------------------------------------------------

  /** Subscribes to every simulation event. Returns an unsubscribe function. */
  on(listener: (event: SimEvent) => void): () => void {
    return this.bus.subscribe(listener);
  }

  get map(): MapView {
    return this.grid;
  }

  get water(): WaterField | null {
    return this.editor.waterField;
  }

  /**
   * What the water would look like if the given tiles held these features instead (null = empty),
   * without changing anything. Lets a director or a tool ask "where would a dam here send the
   * stream?" before committing a villager to it.
   */
  previewWater(changes: readonly { readonly x: number; readonly y: number; readonly kind: string | null }[]): WaterField {
    const overrides = new Map<number, string | null>();
    for (const c of changes) {
      if (!this.grid.inBounds(c.x, c.y)) throw new Error(`Tile ${c.x},${c.y} is off the map.`);
      if (c.kind !== null) this.kinds.features.require(c.kind);
      overrides.set(this.grid.index(c.x, c.y), c.kind);
    }
    return this.editor.previewWater(overrides);
  }

  villagers(): VillagerView[] {
    return [...this.villagerMap.values()].map((v) => v.view(this.clock.timeMs, this.activityOf(v)));
  }

  villager(id: string): VillagerView | undefined {
    const v = this.villagerMap.get(id);
    return v === undefined ? undefined : v.view(this.clock.timeMs, this.activityOf(v));
  }

  features(): FeatureView[] {
    return this.grid.allFeatures().map(copyFeature);
  }

  landmarks(): readonly Landmark[] {
    return this.landmarkIndex.all();
  }

  zones(): readonly ProtectedZone[] {
    return this.protection.zones();
  }

  /** Number of trees of every stage, and the size scripted life steers towards. */
  forest(): { readonly trees: number; readonly target: number } {
    return { trees: this.nature.treeCount(), target: this.treeTarget };
  }

  /** The action catalogue for an LLM, plus a JSON Schema for a list of intents over what exists now. */
  describeActions(): ActionDescription {
    return new ActionDescriber(this.catalog).describe({
      villagerIds: [...this.villagerMap.keys()],
      landmarkIds: this.landmarkIndex.all().map((l) => l.id),
      width: this.grid.width,
      height: this.grid.height,
    });
  }

  /** A compact world summary for an LLM. */
  digest(): string {
    return new DigestBuilder({
      theme: this.theme,
      clock: this.clock,
      grid: this.grid,
      kinds: this.kinds,
      water: this.editor.waterField,
      landmarks: this.landmarkIndex,
      villagers: [...this.villagerMap.values()],
      zones: this.protection.zones(),
      notes: this.notes,
      treeTarget: this.treeTarget,
      weather: this.weatherSystem,
      sites: this.construction.summary(),
      placeables: this.placeables,
      storehouses: this.stockpile.summary(),
      animalCounts: this.animalSystem.countsBySpecies(),
    }).build();
  }

  /** Recent notable events, oldest first. */
  recentEvents(): readonly string[] {
    return [...this.notes];
  }

  // ---- Persistence --------------------------------------------------------------------------

  snapshot(): WorldSnapshot {
    const palette: string[] = [];
    const lookup = new Map<string, number>();
    const tiles = this.grid.groundArray().map((g) => {
      let i = lookup.get(g);
      if (i === undefined) {
        i = palette.length;
        palette.push(g);
        lookup.set(g, i);
      }
      return i;
    });
    const userTiles: number[] = [];
    this.grid.userTileArray().forEach((v, i) => {
      if (v === 1) userTiles.push(i);
    });
    return {
      format: SNAPSHOT_FORMAT,
      version: SNAPSHOT_VERSION,
      seed: this.seed,
      width: this.grid.width,
      height: this.grid.height,
      theme: this.theme,
      clock: { timeMs: this.clock.timeMs, dayLengthMs: this.clock.config.dayLengthMs, startHour: this.clock.config.startHour, ...this.clock.state },
      rngState: this.rng.state,
      ids: this.ids.toJSON(),
      ground: { palette, tiles },
      elevation: [...this.grid.elevationArray()],
      mapVersion: this.grid.version,
      ...(this.expandedFrom === undefined ? {} : { expandedFrom: this.expandedFrom }),
      userTiles,
      features: this.grid.allFeatures().map(copyFeature),
      zones: this.protection.zones().map((z) => ({ ...z, rect: { ...z.rect } })),
      villagers: [...this.villagerMap.values()].map((v) => v.toState()),
      start: this.start,
      treeTarget: this.treeTarget,
      nature: this.nature.state,
      autonomy: this.autonomy.state,
      notes: [...this.notes],
      lastPhase: this.lastPhase,
      weather: this.weatherSystem.state,
      customKinds: this.placeables.customDefinitions().map((d) => JSON.parse(JSON.stringify(d)) as CustomKindDefinition),
      placeableUsage: this.placeables.usage(),
      rockTarget: this.rockTarget,
      animals: this.animalSystem.states(),
      stock: this.stockpile.ledger(),
      mode: this.modeValue,
    };
  }

  // ---- Internals ----------------------------------------------------------------------------

  private configureAutonomy(options: { readonly enabled?: boolean; readonly intervalMs?: number } | undefined): void {
    if (options?.enabled !== undefined) this.autonomy.setEnabled(options.enabled);
    if (options?.intervalMs !== undefined) this.autonomy.setIntervalMs(options.intervalMs);
  }

  /**
   * A new lake takes the wild things standing in it. Buildings, roads, crops and anything the user
   * placed or protected are left for the planner to refuse; this only clears what the water covers.
   */
  private clearDrownedWild(changes: readonly { x: number; y: number; from: number; to: number }[]): void {
    if (this.clearingLake) return;
    this.clearingLake = true;
    try {
      const field = this.editor.waterField;
      for (const change of changes) {
        if (field === null || change.to === 0) continue;
        if (field.standing[this.grid.index(change.x, change.y)] !== 1) continue;
        const feature = this.grid.featureAt(change.x, change.y);
        if (feature === undefined || feature.x !== change.x || feature.y !== change.y) continue;
        if (!this.lostToLake(feature)) continue;
        this.editor.changeFeature(feature, null, 'world');
      }
    } finally {
      this.clearingLake = false;
    }
  }

  private lostToLake(feature: Feature): boolean {
    if (feature.placedBy === 'user') return false;
    if (this.grid.isUserTile(feature.x, feature.y)) return false;
    if (this.protection.zoneAt(feature.x, feature.y) !== undefined) return false;
    const kind = this.kinds.features.get(feature.kind);
    if (kind === undefined) return false;
    if (kind.emitsWater || kind.blocksWater || kind.crossesWater === true) return false;
    if (hasTag(kind, 'built') || hasTag(kind, 'site') || hasTag(kind, 'crop') || hasTag(kind, 'building') || hasTag(kind, 'home')) return false;
    return hasTag(kind, 'tree') || hasTag(kind, 'plant') || hasTag(kind, 'bush') || hasTag(kind, 'rock') || hasTag(kind, 'decoration') || hasTag(kind, 'stump');
  }

  private note(line: string): void {
    this.notes.push(line);
    if (this.notes.length > MAX_NOTES) this.notes.splice(0, this.notes.length - MAX_NOTES);
  }

  private activityOf(v: Villager): string {
    if (v.held) return 'held by the user';
    if (v.task === null) return v.busy !== null ? `working for the user (${v.busy.reason})` : 'idle';
    return v.task.phase === 'walking' ? `going to ${v.task.actionId}` : v.task.actionId;
  }

  private freeSpotNear(p: Point): Point {
    for (let r = 0; r < Math.max(this.grid.width, this.grid.height); r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const q = { x: p.x + dx, y: p.y + dy };
          if (this.sim.walk.isWalkable(q.x, q.y) && this.grid.waterAt(q.x, q.y) === 0) return q;
        }
      }
    }
    throw new Error(`No free tile to put a villager near ${formatPoint(p)}.`);
  }

  /** The nearest dry walkable tile to `p` that nobody stands on, or null when there is none. */
  private openSpotNear(p: Point): Point | null {
    const occupied = new Set([...this.villagerMap.values()].map((v) => `${v.x},${v.y}`));
    for (let r = 0; r < Math.max(this.grid.width, this.grid.height); r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = p.x + dx;
          const y = p.y + dy;
          if (this.grid.inBounds(x, y) && this.sim.walk.isWalkable(x, y) && this.grid.waterAt(x, y) === 0 && !occupied.has(`${x},${y}`)) return { x, y };
        }
      }
    }
    return null;
  }
}

/** The largest n among ids shaped `${prefix}${n}`, so new ids never collide with hand-made ones. */
function highestNumber(ids: readonly string[], prefix: string): number {
  let max = 0;
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue;
    const n = Number(id.slice(prefix.length));
    if (Number.isInteger(n)) max = Math.max(max, n);
  }
  return max;
}
