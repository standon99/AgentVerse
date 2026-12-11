import type { Direction, Point } from './core/geometry.js';
import type { DayPhase } from './world/sim-clock.js';
import type { WeatherKind } from './world/weather.js';
import type { FeatureView, Placer } from './world/tile-grid.js';
import type { WaterChange } from './water/water-system.js';
import type { AnimalMode } from './animals/animal.js';
import type { GameMode } from './building/game-mode.js';

/** Who submitted an intent. `user` outranks `director`, which outranks `autonomy`. */
export type IntentSource = 'user' | 'director' | 'autonomy';

/** One timed step of a movement plan: the villager arrives at (x, y) at simulation time `atMs`. */
export interface PlannedStep {
  readonly x: number;
  readonly y: number;
  readonly atMs: number;
}

/**
 * Everything the simulation reports. A renderer animates from these; the app logs and reacts to
 * them. Every event carries the simulation time it happened at.
 */
export type SimEvent =
  | { readonly type: 'mapChanged'; readonly timeMs: number; readonly world: import('./world.js').World }
  | {
      readonly type: 'intentAccepted';
      readonly timeMs: number;
      readonly intentId: string;
      readonly villagerId: string;
      readonly actionId: string;
      readonly source: IntentSource;
    }
  | {
      readonly type: 'intentRejected';
      readonly timeMs: number;
      readonly villagerId: string;
      readonly actionId: string;
      readonly source: IntentSource;
      readonly code: RejectionCode;
      readonly reason: string;
    }
  | {
      /** A path with timing. The renderer interpolates between steps; a new plan replaces the old. */
      readonly type: 'movementPlanned';
      readonly timeMs: number;
      readonly villagerId: string;
      readonly from: Point;
      readonly steps: readonly PlannedStep[];
    }
  | { readonly type: 'movementStopped'; readonly timeMs: number; readonly villagerId: string; readonly at: Point }
  | {
      readonly type: 'actionStarted';
      readonly timeMs: number;
      readonly villagerId: string;
      readonly actionId: string;
      readonly animation: string;
      readonly durationMs: number;
      readonly facing: Direction;
      readonly target: Point | null;
      readonly seat?: number;
    }
  | {
      readonly type: 'actionFinished';
      readonly timeMs: number;
      readonly villagerId: string;
      readonly actionId: string;
      readonly source: IntentSource;
      /** One line a person or a language model can read, e.g. "Mia chopped a tree at 12,5 (+3 wood)". */
      readonly summary: string;
    }
  | {
      readonly type: 'taskEnded';
      readonly timeMs: number;
      readonly villagerId: string;
      readonly actionId: string;
      readonly outcome: 'failed' | 'cancelled';
      readonly reason: string;
    }
  | {
      readonly type: 'featureChanged';
      readonly timeMs: number;
      readonly x: number;
      readonly y: number;
      readonly before: FeatureView | null;
      readonly after: FeatureView | null;
      readonly by: Placer;
    }
  | { readonly type: 'groundChanged'; readonly timeMs: number; readonly x: number; readonly y: number; readonly ground: string; readonly elevation: number }
  | { readonly type: 'waterChanged'; readonly timeMs: number; readonly changes: readonly WaterChange[] }
  | { readonly type: 'villagerAdded'; readonly timeMs: number; readonly villagerId: string; readonly name: string; readonly at: Point }
  | { readonly type: 'villagerRemoved'; readonly timeMs: number; readonly villagerId: string }
  | { readonly type: 'villagerBusyChanged'; readonly timeMs: number; readonly villagerId: string; readonly busy: boolean; readonly reason: string | null }
  /** The user picked a villager up (held) or let go of it. While held it does nothing and nobody can assign it. */
  | { readonly type: 'villagerHeld'; readonly timeMs: number; readonly villagerId: string; readonly held: boolean; readonly at: Point }
  | {
      /** The user put a held villager down on a tile. */
      readonly type: 'villagerPlaced';
      readonly timeMs: number;
      readonly villagerId: string;
      readonly from: Point;
      readonly at: Point;
      /** Other villagers within two tiles of where it was put down, nearest first. */
      readonly nearby: readonly string[];
    }
  | { readonly type: 'villagerRenamed'; readonly timeMs: number; readonly villagerId: string; readonly name: string }
  | { readonly type: 'dayPhaseHoldChanged'; readonly timeMs: number; readonly held: boolean }
  | { readonly type: 'dayPhaseChanged'; readonly timeMs: number; readonly day: number; readonly phase: DayPhase }
  | { readonly type: 'zoneChanged'; readonly timeMs: number; readonly zoneId: string; readonly protectedNow: boolean }
  | {
      /** A feature moved with its whole footprint (the user dragging it). */
      readonly type: 'featureMoved';
      readonly timeMs: number;
      readonly featureId: string;
      readonly from: Point;
      readonly to: Point;
      readonly feature: FeatureView;
      readonly by: Placer;
    }
  | {
      /** The world moved a villager off a tile it can no longer stand on (water rose, a building went up). */
      readonly type: 'villagerDisplaced';
      readonly timeMs: number;
      readonly villagerId: string;
      readonly from: Point;
      readonly to: Point;
      readonly reason: string;
    }
  | {
      readonly type: 'placementAccepted';
      readonly timeMs: number;
      readonly placementId: string;
      readonly placeable: string;
      readonly source: PlacementSource;
      /** The construction sites made (empty when the thing appeared at once). */
      readonly siteIds: readonly string[];
      readonly tiles: readonly Point[];
      readonly cost: Readonly<Record<string, number>>;
      readonly summary: string;
    }
  | { readonly type: 'placementRejected'; readonly timeMs: number; readonly placeable: string; readonly source: PlacementSource; readonly code: PlacementRejection; readonly reason: string }
  | {
      readonly type: 'siteProgress';
      readonly timeMs: number;
      readonly featureId: string;
      readonly placementId: string;
      readonly delivered: Readonly<Record<string, number>>;
      readonly workLeftMs: number;
      readonly workTotalMs: number;
    }
  | {
      readonly type: 'siteCompleted';
      readonly timeMs: number;
      readonly featureId: string;
      readonly placementId: string;
      readonly placeable: string;
      /** The whole request this piece belongs to ("road" for a road's bridge piece). */
      readonly partOf: string;
      /** This was the placement's last open site: the whole thing is built. */
      readonly placementDone: boolean;
      readonly at: Point;
      /** Who placed it (the builders are whoever came by). */
      readonly placedBy: Placer;
    }
  | { readonly type: 'siteCancelled'; readonly timeMs: number; readonly featureId: string; readonly placementId: string; readonly placeable: string; readonly by: PlacementSource; readonly reason: string }
  | { readonly type: 'weatherChanged'; readonly timeMs: number; readonly from: WeatherKind; readonly to: WeatherKind; readonly untilMs: number }
  /** The user began holding the weather on `kind`, or let go of it (`held` false, `kind` what is showing then). */
  | { readonly type: 'weatherHoldChanged'; readonly timeMs: number; readonly held: boolean; readonly kind: WeatherKind }
  /** The world switched between survival and creative. */
  | { readonly type: 'gameModeChanged'; readonly timeMs: number; readonly mode: GameMode }
  | { readonly type: 'customKindChanged'; readonly timeMs: number; readonly kindId: string; readonly change: 'registered' | 'updated' | 'unregistered' }
  | {
      /**
       * A storehouse's contents changed: villagers stored or took materials, or the storehouse was
       * removed and what was in it was lost (`change` "lost", with `stock` the amounts lost).
       */
      readonly type: 'stockChanged';
      readonly timeMs: number;
      readonly featureId: string;
      readonly at: Point;
      readonly change: 'stored' | 'taken' | 'lost';
      /** The items moved or lost by this change. */
      readonly items: Readonly<Record<string, number>>;
      /** What the storehouse holds after the change (empty once lost). */
      readonly stock: Readonly<Record<string, number>>;
      /** One line for people and models, e.g. "The storehouse at 4,7 was removed; its 8 wood and 3 stone were lost". */
      readonly summary: string;
    }
  | { readonly type: 'animalAdded'; readonly timeMs: number; readonly animalId: string; readonly species: string; readonly at: Point; readonly home: Point }
  | { readonly type: 'animalRemoved'; readonly timeMs: number; readonly animalId: string }
  | {
      /** The same timed path a villager's `movementPlanned` carries, for an animal. A new plan replaces the old. */
      readonly type: 'animalMovementPlanned';
      readonly timeMs: number;
      readonly animalId: string;
      readonly from: Point;
      readonly steps: readonly PlannedStep[];
    }
  | {
      /** An animal went idle, started walking or began to graze; `animation` is the tag to play. */
      readonly type: 'animalStateChanged';
      readonly timeMs: number;
      readonly animalId: string;
      readonly state: AnimalMode;
      readonly animation: string;
      readonly at: Point;
      readonly facing: Direction;
    }
  | {
      /** The world moved an animal off a tile it can no longer stand on (water rose, a building went up). */
      readonly type: 'animalDisplaced';
      readonly timeMs: number;
      readonly animalId: string;
      readonly from: Point;
      readonly to: Point;
      readonly reason: string;
    }
  /** The user picked an animal up (held) or let go of it. */
  | { readonly type: 'animalHeld'; readonly timeMs: number; readonly animalId: string; readonly held: boolean; readonly at: Point }
  | { readonly type: 'animalPlaced'; readonly timeMs: number; readonly animalId: string; readonly from: Point; readonly at: Point };

/** Who may place things: the user and the director. Scripted life only builds what they placed. */
export type PlacementSource = 'user' | 'director';

export type PlacementRejection = 'unknown_placeable' | 'bad_request' | 'no_room' | 'protected' | 'unreachable' | 'would_enclose' | 'too_big' | 'too_many';

export type SimEventType = SimEvent['type'];

/** Machine-readable rejection reasons; each rejection also carries a sentence for people and models. */
export type RejectionCode =
  | 'unknown_action'
  | 'unknown_villager'
  | 'villager_busy'
  | 'villager_occupied'
  | 'bad_target'
  | 'target_missing'
  | 'target_unsuitable'
  | 'target_reserved'
  | 'protected'
  | 'precondition'
  | 'missing_resources'
  | 'unreachable';
