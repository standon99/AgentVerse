// The village world simulation. Pure logic: no screen, no I/O, no wall clock, no Math.random.

export { World, NEARBY_TILES, MAX_NAME_LENGTH, MAX_VILLAGERS, MAX_CUSTOM_LISTED, type AddInhabitantResult, type WorldOptions, type WorldParts, type WorldExtensions, type UserEdit, type EditResult, type PlaceResult, type PlacementResult, type PlacementPreview, type AnimalPlaceResult } from './world.js';
export type { SimEvent, SimEventType, IntentSource, PlannedStep, RejectionCode, PlacementSource, PlacementRejection } from './events.js';

export {
  PlaceableCatalog,
  STOCK_PLACEABLES,
  PLACEABLE_CATEGORIES,
  CUSTOM_PREFIX,
  MAX_CUSTOM_FOOTPRINT,
  validateCustomKind,
  type PlaceableDefinition,
  type PlaceableCategory,
  type PlacementShape,
  type PlacementForm,
  type CustomKindDefinition,
  type PlaceableUsage,
} from './building/placeables.js';
export { PlacementPlanner, MAX_SPAN, VILLAGE_CENTRE_REF, type PlacementRequest, type PlacementPlan, type PlannedPiece, type PlaceRef } from './building/placement-planner.js';
export { assessSiting, isRoadNode, isRoadOrBridge, sitingSentence, sitingView, type SitingView, type SitingRule, type SitingStrength, type SitingRequirement, type SitingReport } from './building/siting.js';
export { ConstructionService } from './building/construction.js';
export { Stockpile, STORE_TAG, type StockLedger } from './building/stockpile.js';
export { GAME_MODES, MATERIALS, countResources, isGameMode, isMaterial, shortfallOf, type GameMode, type Material, type ResourceCounts } from './building/game-mode.js';
export { allocateSiteWork, blockedReason, workOrder, BUILDERS_PER_SITE, type Job, type WorkInput, type WorkSite, type Worker } from './autonomy/site-work.js';
export { STOCK_SPECIES, MAX_ANIMALS, type SpeciesDefinition } from './animals/species.js';
export { ANIMAL_ANIMATIONS, type AnimalMode, type AnimalState, type AnimalView } from './animals/animal.js';
export { PlaceableDescriber, type PlaceableDescription, type PlaceableSummary } from './llm/placeable-describer.js';
export { WeatherSystem, WEATHER_KINDS, WEATHER_EFFECTS, DEFAULT_WEATHER_TABLE, isWeatherKind, type WeatherKind, type WeatherState, type WeatherEffects, type WeatherOdds, type WeatherTable } from './world/weather.js';

export type { Intent, IntentResult, IntentTarget, ActionDefinition, ActionTargetSpec, ConditionSpec, EffectSpec, RuleParams, StandMode, TargetKind } from './actions/action-types.js';
export { ActionCatalog } from './actions/action-catalog.js';
export { DEFAULT_ACTIONS } from './actions/default-actions.js';
export { createDefaultRules, type ConditionRule, type EffectRule, type TileRule, type RuleRegistries } from './actions/rules.js';
export type { ActionContext, SimServices } from './actions/sim-services.js';
export { mayReplace } from './actions/intent-validator.js';

export { AutonomyPlanner, DEFAULT_AUTONOMY_OPTIONS, SUPPLY_ACTIONS, type AutonomyOption, type AutonomyContext, type AutonomyState } from './autonomy/autonomy-planner.js';

export { WorldGenerator, type GenerateOptions, type GeneratedWorld } from './generation/world-generator.js';
export { WILD_MEADOW, BUILT_IN_THEMES, applyThemeToKinds, type WorldTheme } from './generation/theme.js';

export { ActionDescriber, type ActionDescription, type ActionSummary, type JsonSchema, type JsonValue } from './llm/action-describer.js';
export { DigestBuilder, type SiteGroup, type StorehouseSummary } from './llm/digest.js';
export { parseDirectorPlan } from './llm/director-plan.js';

export { readSnapshot, SNAPSHOT_FORMAT, SNAPSHOT_VERSION, type WorldSnapshot } from './persistence/snapshot.js';

/** Portable map data and its version. */
export { readMapData, MAP_FORMAT, MAP_VERSION, type MapData } from './persistence/map-data.js';

export { AsciiMap, DEFAULT_GLYPHS, type GlyphTable, type AsciiOptions } from './render/ascii-map.js';

export { Pathfinder, WorldWalkability, DEEP_WATER, SHALLOW_WATER_COST, type Walkability } from './villagers/pathfinder.js';
export { STEP_MS } from './villagers/task-runner.js';
export type { VillagerView, VillagerState, Needs, NeedId, Task, TaskTarget, Movement, BusyLock } from './villagers/villager.js';

export { WaterSystem, diffWater, NO_FLOW, OFF_MAP, type WaterField, type WaterTerrain, type WaterChange } from './water/water-system.js';
export { GridWaterTerrain } from './water/grid-water-terrain.js';

export { createDefaultKinds, DEFAULT_FEATURE_KINDS, DEFAULT_GROUND_KINDS, DEFAULT_ITEM_KINDS, hasTag, footprintOf, type FeatureKind, type GroundKind, type ItemKind, type KindRegistries, type HarvestSpec, type TransitionSpec, type SpreadSpec } from './world/kinds.js';
export { defaultLandmarkDetectors, LandmarkIndex, type Landmark, type LandmarkDetector, type LandmarkSource } from './world/landmarks.js';
export type { MapView } from './world/map-view.js';
export type { ProtectedZone } from './world/protection.js';
export { FEATURE_VARIANT_LIMIT, isFeatureVariant } from './world/feature-variant.js';
export { CROWN, crownTiles, treeRoomView, treeAdvice, treeSpotsCoveringTile, whatTreeWouldCover, type TreeRoomView } from './world/tree-room.js';
export { SimClock, DEFAULT_CLOCK, type ClockConfig, type DayPhase } from './world/sim-clock.js';
export { TileGrid, copyFeature, footprintTiles, type Feature, type FeatureView, type Placer, type SiteState } from './world/tile-grid.js';

export type { Point, Rect, Direction } from './core/geometry.js';
export { SeededRandom } from './core/random.js';
export { Registry } from './core/registry.js';
export { IdSource } from './core/id-source.js';
export { clearVillage } from './demo/clear-village.js';
export { buildStarterVillage, type StarterVillageReport } from './demo/starter-village.js';

export { bagLevel } from './villagers/baggage.js';
export { CART_LIMIT } from './villagers/cart.js';
