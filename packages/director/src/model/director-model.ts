import type { JsonSchema, Point, VillagerView } from '@agent-village/sim';
import type { DirectorPlan, PlanIntent, PlanPlacement, TokenUsage } from '../plan.js';

/** A standing instruction as models see it. */
export interface InstructionView {
  readonly id: string;
  readonly text: string;
  /** Director actions finished since the instruction was given, by action id. */
  readonly progress: Readonly<Record<string, number>>;
}

/** What happened to one intent of the previous plan. */
export interface IntentOutcome {
  readonly intent: PlanIntent;
  /** `repeat` = dropped by the director because the same intent was just rejected. */
  readonly status: 'accepted' | 'rejected' | 'repeat';
  /** The sim's rejection code (`villager_busy`, `protected`, `missing_resources`, ...). */
  readonly code?: string;
  /** The sim's sentence: what will happen, or why not. */
  readonly message: string;
}

/** What happened to one placement of the previous plan. */
export interface PlacementOutcome {
  readonly placement: PlanPlacement;
  readonly status: 'accepted' | 'rejected' | 'repeat';
  /** The sim's code (`no_room`, `would_enclose`, `protected`, ...). */
  readonly code?: string;
  /** What will be built, or why not. */
  readonly message: string;
}

/**
 * The same facts as the prompt text, structured. Language models read `system` and `context`;
 * the scripted model, which has no language understanding beyond keywords, reads this.
 */
export interface PlanSituation {
  readonly theme: string;
  readonly instructions: readonly InstructionView[];
  readonly villagers: readonly VillagerView[];
  readonly landmarks: readonly { readonly id: string; readonly kind: string; readonly center: Point }[];
  readonly lastOutcomes: readonly IntentOutcome[];
  readonly lastPlacements: readonly PlacementOutcome[];
  /** Placeable ids the world offers now, with the request forms each takes. */
  readonly placeables: readonly { readonly id: string; readonly forms: string }[];
}

export interface PlanRequest {
  /** Stable text: role, rules, action catalogue, reply format. Identical between calls, so it caches. */
  readonly system: string;
  /** Changing text: theme, instructions, feedback, world digest. */
  readonly context: string;
  /** The full reply schema; models may send a portable subset but must check replies against this. */
  readonly schema: JsonSchema;
  readonly situation: PlanSituation;
}

export type PlanFailureKind =
  | 'no_key'
  | 'auth'
  | 'not_found'
  | 'rate_limited'
  | 'network'
  | 'server'
  | 'bad_request'
  | 'refusal'
  | 'max_tokens'
  | 'invalid_plan'
  | 'unknown';

export type PlanResult =
  | { readonly ok: true; readonly plan: DirectorPlan; readonly usage: TokenUsage; readonly calls: number }
  | { readonly ok: false; readonly kind: PlanFailureKind; readonly message: string; readonly usage: TokenUsage; readonly calls: number };

/**
 * One planning backend: the Claude API, a local OpenAI-compatible server, or the keyword planner.
 * `plan` never rejects; every failure is a result with a readable message, and `usage` counts
 * what was spent even when it failed. `calls` is how many requests were sent (a reply that fails
 * validation is retried once).
 */
export interface DirectorModel {
  /** Shown to the user, e.g. "claude-haiku-5-5" or "local qwen3.5:4b". */
  readonly label: string;
  /** Key into the price table; local and scripted models cost nothing. */
  readonly priceKey: string;
  plan(request: PlanRequest): Promise<PlanResult>;
}
