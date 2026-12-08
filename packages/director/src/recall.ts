import type { PlanTrigger } from './events.js';

/** Initial wait before reconsidering construction that has stopped progressing. */
export const STALLED_AFTER_MS = 120_000;
/** How long regular cadence looks defer to pending work. */
export const PLAN_PATIENCE_MS = 900_000;
/** Stall waits double after each call, then stay at fifteen minutes. */
const STALL_DELAYS = [STALLED_AFTER_MS, 240_000, 480_000, 900_000] as const;

/** Delays for the limited retries after a fruitless plan or transient failure. */
const RETRY_DELAYS = [30_000, 120_000] as const;

/** Returns the next retry deadline, or null once the allowance is used up. */
export function retryAt(at: number, attempts: number): number | null {
  const delay = RETRY_DELAYS[attempts];
  return delay === undefined ? null : at + delay;
}

/** Advances the stall backoff after a call and resets it on progress or a new instruction. */
export function updateStalledCalls(calls: number, event: 'plan_stalled' | 'progress' | 'instruction'): number {
  return event === 'plan_stalled' ? Math.min(calls + 1, STALL_DELAYS.length - 1) : 0;
}

/** Deadlines and outstanding work used to choose the next look. */
interface RecallState {
  /** Time of the next regular look. */
  readonly cadenceAt: number;
  /** Earliest look allowed by the follow-up gap. */
  readonly soonest: number;
  /** Whether an instruction still needs attention. */
  readonly standing: boolean;
  /** Number of director tasks still running. */
  readonly tasks: number;
  /** Number of director placements still under construction. */
  readonly placements: number;
  /** Time of the last progress or stall look, used as the start of the stall wait. */
  readonly progressAt: number;
  /** Number of stalled recalls that reached the model since the last reset. */
  readonly stalledCalls: number;
  /** Whether a completion recall is waiting to run. */
  readonly finished: boolean;
  /** Deadline for a retry, if one is scheduled. */
  readonly retryAt: number | null;
}

/**
 * Chooses the next look. Cadence wins without a standing instruction or while tasks run.
 * Waiting construction can only bring a stall recall forward. Otherwise completion gets
 * first chance, then retry, with cadence as the default.
 */
export function nextRecall(state: RecallState): { at: number; trigger: PlanTrigger } {
  const cadence = { at: state.cadenceAt, trigger: 'cadence' } as const;
  if (!state.standing || state.tasks > 0) return cadence;
  if (state.placements > 0) {
    const delay = STALL_DELAYS[state.stalledCalls] ?? STALLED_AFTER_MS;
    const at = Math.max(state.soonest, state.progressAt + delay);
    return at <= cadence.at ? { at, trigger: 'plan_stalled' } : cadence;
  }
  if (state.finished && state.soonest <= cadence.at) return { at: state.soonest, trigger: 'plan_done' };
  if (state.retryAt !== null && state.retryAt <= cadence.at) return { at: state.retryAt, trigger: 'retry' };
  return cadence;
}

/**
 * Checks whether pending work blocks this look. New instructions and stall recalls can
 * interrupt it immediately, and cadence can interrupt once the patience limit passes.
 */
export function blocksPlan(trigger: PlanTrigger, appliedAt: number | null, now: number): boolean {
  if (appliedAt === null || trigger === 'instruction' || trigger === 'queued' || trigger === 'plan_stalled') return false;
  return trigger !== 'cadence' || now - appliedAt <= PLAN_PATIENCE_MS;
}

/** Identifies looks prompted by the outcome or progress of a plan. */
export function isPlanRecall(trigger: PlanTrigger): boolean {
  return trigger === 'plan_done' || trigger === 'plan_stalled' || trigger === 'retry';
}

/**
 * Rechecks a scheduled trigger against the current deadline. Instructions take priority,
 * then a due recall can replace a stale trigger. A recall that is no longer due is dropped.
 */
export function resolveRecall(trigger: PlanTrigger, next: ReturnType<typeof nextRecall>, now: number): PlanTrigger | null {
  if (trigger === 'instruction' || trigger === 'queued') return trigger;
  if (next.at <= now && (isPlanRecall(next.trigger) || trigger === 'cadence' || isPlanRecall(trigger))) return next.trigger;
  return isPlanRecall(trigger) ? null : trigger;
}
