import type { VillagerId } from './villager.js';

/**
 * The village world as the view sees it. The simulation lives in the core; the view receives an
 * initial `WorldView` and then a stream of `WorldUpdate`s, and draws from those alone. Movement is
 * sent as timed plans that the view interpolates, never as per-frame positions, so the view can
 * stop and resume at any moment and the world carries on without it.
 *
 * Coordinates are tiles: x grows east, y grows south. Times are simulation milliseconds, which
 * advance at the same rate as real time.
 */

export interface TilePoint {
  readonly x: number;
  readonly y: number;
}

/** Eight compass directions, as the simulation reports facing. */
export type Facing = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

export type DayPhaseName = 'night' | 'dawn' | 'day' | 'dusk';

/** Who gave a villager its current task. */
export type TaskSource = 'user' | 'director' | 'autonomy';

export type WeatherName = 'clear' | 'cloudy' | 'rain' | 'storm' | 'fog';

/** What the user picks for the sky: one weather to hold, or `automatic` to let it change by itself again. */
export type TimeOfDayChoice = DayPhaseName | 'automatic';
export type WeatherChoice = WeatherName | 'automatic';

/** What an open construction site will become, and how far along it is. */
export interface WorldSite {
  /** Feature kind it becomes (a hut, a bridge); null when it becomes ground (a road, a farm plot). */
  readonly feature: string | null;
  /** 0 to 1, whole percent: materials delivered count for the first half, work done for the rest. */
  readonly progress: number;
  /** The build this piece belongs to: a road is many sites with one placement id. */
  readonly placementId?: string;
  /** Outstanding materials, with a reason when the village cannot supply them. */
  readonly status?: string;
}

/** How the world is played: survival builds with gathered wood and stone, creative places freely. */
export type GameMode = 'survival' | 'creative';

/** The village's wood and stone: in storehouses plus in villagers' arms. */
export interface ResourceCounts {
  readonly stored?: Readonly<Record<string, number>>;
  readonly wood: number;
  readonly stone: number;
}

/**
 * One thing in the world: a tree, a rock, a dam, a hut. `kind` is a simulation feature kind id.
 * (x, y) is the top-left tile of its footprint; `w` and `h` are the footprint in tiles and are
 * left out when it is one tile, which almost every feature is.
 */
export interface WorldFeature {
  readonly cartFrame?: number;
  readonly id: string;
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly w?: number;
  readonly h?: number;
  /** Fixed picture choice. Older features use their tile instead. */
  readonly variant?: number;
  /** Only on a construction site. */
  readonly site?: WorldSite;
  /** A dam tile's direction and whether it carries the overflow. */
  readonly dam?: { readonly spillway: boolean; readonly axis: 'row' | 'column' };
  /** Shared by the tiles of one dam run. */
  readonly damGroup?: string;
}

/** What the view needs to know about a feature kind to offer actions on it. */
export interface FeatureKindInfo {
  readonly id: string;
  readonly label: string;
  /** Tags such as "choppable", "quarryable", "dam" that select which actions apply. */
  readonly tags: readonly string[];
  /** Nobody can stand on it (a tree, a rock). */
  readonly blocksMovement: boolean;
}

/** One step of a path: the villager arrives on tile (x, y) at simulation time `atMs`. */
export interface TimedStep {
  readonly x: number;
  readonly y: number;
  readonly atMs: number;
}

/** A walk: leaves `from` at `startMs` and reaches each step at its time. */
export interface MovementPlan {
  readonly startMs: number;
  readonly from: TilePoint;
  readonly steps: readonly TimedStep[];
}

/** An action being performed on the spot, with the simulation's animation tag ("chop", "fish"). */
export interface ActionPlay {
  readonly actionId: string;
  readonly animation: string;
  readonly startMs: number;
  readonly durationMs: number;
  readonly facing: Facing;
  readonly target: TilePoint | null;
  readonly seat?: number;
}

export interface TaskInfo {
  readonly actionId: string;
  readonly source: TaskSource;
}

export interface VillagerCargo {
  readonly bag: 0 | 1 | 2 | 3;
  readonly cart?: { readonly id: string; readonly frame: number; readonly at: TilePoint };
}

export interface WorldVillager {
  readonly cargo?: VillagerCargo;
  readonly id: VillagerId;
  readonly name: string;
  /** The tile it stands on (or last stood on, while walking). */
  readonly x: number;
  readonly y: number;
  readonly facing: Facing;
  readonly movement: MovementPlan | null;
  readonly action: ActionPlay | null;
  readonly task: TaskInfo | null;
  /** Doing real agent work for the user (or asleep), so village life leaves it alone. */
  readonly busy: boolean;
  /** Being carried by the user right now. */
  readonly held: boolean;
}

/**
 * An animal: a chicken, a sheep, a dog. A different kind of thing from a villager on purpose: it
 * has no name, task or agent, only where it is, its walk and what it is doing with its time.
 */
export interface WorldAnimal {
  readonly id: string;
  /** Simulation species id: chicken, sheep, cow, dog, cat, duck. */
  readonly species: string;
  /** The tile it stands on (or last stood on, while walking). */
  readonly x: number;
  readonly y: number;
  readonly facing: Facing;
  readonly movement: MovementPlan | null;
  /** What it is doing when it is not walking: standing, or pausing to graze. */
  readonly state: AnimalState;
  /** When `state` began, in simulation milliseconds, so a one-shot pose can be timed from it. */
  readonly sinceMs: number;
  /** Being carried by the user right now. */
  readonly held: boolean;
}

/** What an animal is doing, as the simulation reports it. */
export type AnimalState = 'idle' | 'walking' | 'grazing';

export interface WorldView {
  /** Shown in the browser preview so a world can be reproduced with `?seed=`. */
  readonly seed: string;
  readonly width: number;
  readonly height: number;
  readonly timeMs: number;
  readonly dayPhase: DayPhaseName;
  readonly timeOfDayHeld?: boolean;
  /** Ground kind id per tile, row by row. */
  readonly ground: readonly string[];
  /** Water depth per tile, row by row: 0 dry, 1 shallow, 2 or more deep. */
  readonly water: readonly number[];
  readonly weather: WeatherName;
  /** The user is holding the weather: it does not change by itself until they choose automatic. */
  readonly weatherHeld: boolean;
  /** Every feature once, at its top-left tile. */
  readonly features: readonly WorldFeature[];
  readonly villagers: readonly WorldVillager[];
  readonly animals: readonly WorldAnimal[];
  readonly featureKinds: readonly FeatureKindInfo[];
  /** The middle of the village, where the camera starts. */
  readonly centre: TilePoint;
  readonly mode: GameMode;
  readonly resources: ResourceCounts;
}

/** One change to the world. A batch of these arrives after every simulation tick that changed anything. */
export type WorldChange =
  | { readonly type: 'ground'; readonly x: number; readonly y: number; readonly ground: string }
  | { readonly type: 'water'; readonly tiles: readonly { readonly x: number; readonly y: number; readonly depth: number }[] }
  /** The feature on a tile, after the change; null when the tile is now empty. */
  | { readonly type: 'feature'; readonly x: number; readonly y: number; readonly feature: WorldFeature | null }
  /** A feature was dragged: it leaves `from` and stands where `feature` (with its new position) says. */
  | { readonly type: 'feature-moved'; readonly from: TilePoint; readonly feature: WorldFeature }
  /** A construction site got materials or work; `progress` is as in WorldSite. */
  | { readonly type: 'site-progress'; readonly featureId: string; readonly progress: number }
  /** The world moved a villager off a tile it can no longer stand on (rising water, a new building). */
  | { readonly type: 'displaced'; readonly villagerId: VillagerId; readonly to: TilePoint }
  | { readonly type: 'weather'; readonly weather: WeatherName }
  /** The user began holding the weather, or let go of it. */
  | { readonly type: 'time-of-day-hold'; readonly held: boolean }
  | { readonly type: 'weather-hold'; readonly held: boolean }
  /** A new walk replaces any previous one. */
  | { readonly type: 'movement'; readonly villagerId: VillagerId; readonly plan: MovementPlan }
  | { readonly type: 'stopped'; readonly villagerId: VillagerId; readonly at: TilePoint; readonly atMs: number }
  | { readonly type: 'action-started'; readonly villagerId: VillagerId; readonly action: ActionPlay }
  | {
      readonly type: 'action-ended';
      readonly villagerId: VillagerId;
      readonly actionId: string;
      readonly outcome: 'finished' | 'failed' | 'cancelled';
      /** What happened, in a sentence: "Mia chopped down the tree at 12,5 (+3 wood)". */
      readonly text: string;
    }
  | { readonly type: 'task'; readonly villagerId: VillagerId; readonly task: TaskInfo | null }
  | { readonly type: 'busy'; readonly villagerId: VillagerId; readonly busy: boolean }
  | { readonly type: 'villager-added'; readonly villager: WorldVillager }
  | { readonly type: 'villager-removed'; readonly villagerId: VillagerId }
  | { readonly type: 'day-phase'; readonly phase: DayPhaseName; readonly day: number }
  | { readonly type: 'held'; readonly villagerId: VillagerId; readonly held: boolean }
  /** Put down by the user on a tile: it stands there now, with no walk under way. */
  | { readonly type: 'placed'; readonly villagerId: VillagerId; readonly at: TilePoint; readonly nearby: readonly VillagerId[] }
  | { readonly type: 'renamed'; readonly villagerId: VillagerId; readonly name: string }
  | { readonly type: 'animal-added'; readonly animal: WorldAnimal }
  | { readonly type: 'animal-removed'; readonly animalId: string }
  /** A new walk replaces any previous one. */
  | { readonly type: 'animal-movement'; readonly animalId: string; readonly plan: MovementPlan }
  /** It stood still, started walking or began to graze, at `at`, facing `facing`. */
  | { readonly type: 'animal-state'; readonly animalId: string; readonly state: AnimalState; readonly at: TilePoint; readonly facing: Facing; readonly atMs: number }
  /** The world moved an animal off a tile it can no longer stand on. */
  | { readonly type: 'animal-displaced'; readonly animalId: string; readonly to: TilePoint }
  | { readonly type: 'animal-held'; readonly animalId: string; readonly held: boolean; readonly at: TilePoint }
  /** Put down by the user on a tile: it stands there now, with no walk under way. */
  | { readonly type: 'animal-placed'; readonly animalId: string; readonly at: TilePoint }
  /** The game mode was switched. */
  | { readonly type: 'mode'; readonly mode: GameMode }
  /** The village's wood and stone changed. */
  | { readonly type: 'cargo'; readonly villagerId: VillagerId; readonly cargo: VillagerCargo }
  | { readonly type: 'resources'; readonly resources: ResourceCounts }
  /** A site's outstanding materials changed; null when all are delivered. */
  | { readonly type: 'site-status'; readonly featureId: string; readonly status: string | null };

export interface WorldUpdate {
  /** A complete view when the map is replaced. */
  readonly replacement?: WorldView;
  /** Simulation time after the tick; also a heartbeat the view keeps its clock in step with. */
  readonly timeMs: number;
  readonly changes: readonly WorldChange[];
}

export type WorldTarget =
  | { readonly type: 'none' }
  | { readonly type: 'tile'; readonly x: number; readonly y: number }
  | { readonly type: 'feature'; readonly featureId: string }
  | { readonly type: 'villager'; readonly villagerId: VillagerId };

/**
 * Something the user asks a villager to do in the world. Always submitted with the user's
 * authority. With no `villagerId`, the core picks the nearest villager who is free.
 */
export interface WorldIntentRequest {
  readonly villagerId?: VillagerId;
  readonly actionId: string;
  readonly target?: WorldTarget;
}

export type PickUpReply = { readonly ok: true; readonly from: TilePoint } | { readonly ok: false; readonly reason: string };

/**
 * Where a carried villager ended up. `placed`: exactly where it was dropped; `nearby`: the drop
 * tile could not take it, so the nearest one that could; `returned`: back where it was picked up
 * (no free tile near the drop, or the drop was cancelled). `reason` says why when not `placed`.
 */
export interface DropReply {
  readonly outcome: 'placed' | 'nearby' | 'returned';
  readonly at: TilePoint;
  readonly reason?: string;
  /**
   * Other villagers within two tiles of where it landed. Unused for now; a later milestone will
   * let the user drag two villagers together to share context.
   */
  readonly nearby: readonly VillagerId[];
}

/** Where a carried animal ended up: exactly where it was dropped, or back where it was picked up. */
export interface AnimalDropReply {
  readonly outcome: 'placed' | 'returned';
  readonly at: TilePoint;
  readonly reason?: string;
}

export type WorldIntentReply =
  | { readonly accepted: true; readonly villagerId: VillagerId; readonly summary: string }
  | { readonly accepted: false; readonly reason: string };
