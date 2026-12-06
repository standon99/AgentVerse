import type { Direction, Point } from './core/geometry.js';
import type { DayPhase } from './world/sim-clock.js';
import type { FeatureView, Placer } from './world/tile-grid.js';
import type { WaterChange } from './water/water-system.js';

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
  | { readonly type: 'dayPhaseChanged'; readonly timeMs: number; readonly day: number; readonly phase: DayPhase }
  | { readonly type: 'zoneChanged'; readonly timeMs: number; readonly zoneId: string; readonly protectedNow: boolean };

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
