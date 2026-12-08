import type { PlanFailureKind, IntentOutcome, PlacementOutcome } from './model/director-model.js';
import type { TokenUsage } from './plan.js';
import type { UsageSnapshot } from './usage/usage-meter.js';

export interface Instruction {
  readonly id: string;
  readonly text: string;
  /** Clock time it was given. */
  readonly createdAt: number;
  /**
   * Director progress since it was given: finished actions by action id, plus `place:<kind>` for
   * placements accepted and `built:<kind>` for placements fully built.
   */
  readonly progress: Readonly<Record<string, number>>;
}

/** What set off a planning attempt. */
export type PlanTrigger = 'play' | 'instruction' | 'cadence' | 'plan_done' | 'plan_stalled' | 'retry' | 'visible' | 'queued';

export type SkipReason = 'paused' | 'hidden' | 'no_free_villagers' | 'nothing_changed' | 'plan_in_progress';

export type LimitKind = 'calls_per_hour' | 'daily_tokens';

export type DirectorState = 'off' | 'paused' | 'hidden' | 'limited' | 'planning' | 'waiting';

export interface DirectorStatus {
  readonly state: DirectorState;
  readonly playing: boolean;
  readonly visible: boolean;
  readonly model: string;
  /** When the director next looks at the world on its own; null while off, paused or hidden. */
  readonly nextCheckAt: number | null;
  readonly runningTasks: number;
  readonly buildingPlacements: number;
  readonly limit: LimitKind | null;
}

/** Everything the director reports, for the UI and logs. Times are clock milliseconds. */
export type DirectorEvent =
  | { readonly type: 'statusChanged'; readonly at: number; readonly status: DirectorStatus }
  | {
      readonly type: 'planRequested';
      readonly at: number;
      readonly trigger: PlanTrigger;
      readonly model: string;
      /** Characters of stable system text and of changing context sent. */
      readonly promptChars: { readonly system: number; readonly context: number };
    }
  | {
      readonly type: 'planApplied';
      readonly at: number;
      readonly note: string;
      readonly outcomes: readonly IntentOutcome[];
      /** What became of the plan's placements. */
      readonly placements: readonly PlacementOutcome[];
      /** Instructions the model reported complete in this plan. */
      readonly completed: readonly string[];
      readonly usage: TokenUsage;
    }
  | { readonly type: 'instructionAdded'; readonly at: number; readonly instruction: Instruction }
  | { readonly type: 'instructionCompleted'; readonly at: number; readonly instruction: Instruction }
  | { readonly type: 'instructionRemoved'; readonly at: number; readonly id: string }
  | { readonly type: 'skipped'; readonly at: number; readonly reason: SkipReason; readonly message: string }
  | { readonly type: 'limitReached'; readonly at: number; readonly limit: LimitKind; readonly resumesAt: number; readonly message: string }
  | { readonly type: 'error'; readonly at: number; readonly kind: PlanFailureKind | 'restore' | 'input'; readonly message: string }
  | { readonly type: 'usage'; readonly at: number; readonly meter: UsageSnapshot };

export type DirectorEventType = DirectorEvent['type'];
