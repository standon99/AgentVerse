// The village world simulation. Pure logic: no screen, no I/O, no wall clock, no Math.random.

export { World, NEARBY_TILES, MAX_NAME_LENGTH, type WorldOptions, type WorldParts, type WorldExtensions, type UserEdit, type EditResult, type PlaceResult } from './world.js';
export type { SimEvent, SimEventType, IntentSource, PlannedStep, RejectionCode } from './events.js';

export type { Intent, IntentResult, IntentTarget, ActionDefinition, ActionTargetSpec, ConditionSpec, EffectSpec, RuleParams, StandMode, TargetKind } from './actions/action-types.js';
export { ActionCatalog } from './actions/action-catalog.js';
export { DEFAULT_ACTIONS } from './actions/default-actions.js';
export { createDefaultRules, type ConditionRule, type EffectRule, type TileRule, type RuleRegistries } from './actions/rules.js';
export type { ActionContext, SimServices } from './actions/sim-services.js';
export { mayReplace } from './actions/intent-validator.js';

export { AutonomyPlanner, DEFAULT_AUTONOMY_OPTIONS, type AutonomyOption, type AutonomyContext, type AutonomyState } from './autonomy/autonomy-planner.js';

export { WorldGenerator, type GenerateOptions, type GeneratedWorld } from './generation/world-generator.js';
export { WILD_MEADOW, BUILT_IN_THEMES, type WorldTheme } from './generation/theme.js';

export { ActionDescriber, type ActionDescription, type ActionSummary, type JsonSchema, type JsonValue } from './llm/action-describer.js';
export { DigestBuilder } from './llm/digest.js';
export { parseDirectorPlan } from './llm/director-plan.js';

export { readSnapshot, SNAPSHOT_FORMAT, SNAPSHOT_VERSION, type WorldSnapshot } from './persistence/snapshot.js';

export { AsciiMap, DEFAULT_GLYPHS, type GlyphTable, type AsciiOptions } from './render/ascii-map.js';

export { Pathfinder, WorldWalkability, DEEP_WATER, SHALLOW_WATER_COST, type Walkability } from './villagers/pathfinder.js';
export { STEP_MS } from './villagers/task-runner.js';
export type { VillagerView, VillagerState, Needs, NeedId, Task, TaskTarget, Movement, BusyLock } from './villagers/villager.js';

export { WaterSystem, diffWater, NO_FLOW, OFF_MAP, type WaterField, type WaterTerrain, type WaterChange } from './water/water-system.js';
export { GridWaterTerrain } from './water/grid-water-terrain.js';

export { createDefaultKinds, DEFAULT_FEATURE_KINDS, DEFAULT_GROUND_KINDS, DEFAULT_ITEM_KINDS, hasTag, type FeatureKind, type GroundKind, type ItemKind, type KindRegistries, type HarvestSpec, type TransitionSpec, type SpreadSpec } from './world/kinds.js';
export { defaultLandmarkDetectors, LandmarkIndex, type Landmark, type LandmarkDetector, type LandmarkSource } from './world/landmarks.js';
export type { MapView } from './world/map-view.js';
export type { ProtectedZone } from './world/protection.js';
export { SimClock, DEFAULT_CLOCK, type ClockConfig, type DayPhase } from './world/sim-clock.js';
export { TileGrid, type Feature, type FeatureView, type Placer } from './world/tile-grid.js';

export type { Point, Rect, Direction } from './core/geometry.js';
export { SeededRandom } from './core/random.js';
export { Registry } from './core/registry.js';
export { IdSource } from './core/id-source.js';
