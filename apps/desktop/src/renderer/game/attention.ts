import type { TilePoint } from '@agent-village/protocol';

/** Tunables for a villager that needs the user and walks over to the cursor. */
export const ATTENTION_TUNING = {
  /** The cursor may wander this many tiles from where the villager was sent before it follows. */
  followTiles: 2,
  /** At most one new walk order per villager this often, however much the cursor moves. */
  throttleMs: 1500,
  /** Within this many tiles of its spot it counts as arrived, and hops. */
  arrivedTiles: 1,
  /** After the user put it down somewhere, the cursor must move this far before it follows again. */
  anchoredTiles: 6,
} as const;

export interface AttentionState {
  /** Where it was last sent; null before the first order. */
  target: TilePoint | null;
  lastSentAt: number;
  hopped: boolean;
  /** Simulation time the hop started, for the animation. */
  hopStartMs: number | null;
  /** The user put it down here: it stays until the cursor moves far away. */
  anchored: boolean;
}

export function freshAttention(): AttentionState {
  return { target: null, lastSentAt: Number.NEGATIVE_INFINITY, hopped: false, hopStartMs: null, anchored: false };
}

/**
 * The user dropped a villager that needs them: it stays where it was put (no walking back to
 * the cursor, no second hop) until the cursor moves well away from there.
 */
export function anchorAttention(state: AttentionState, at: TilePoint): void {
  state.target = { x: at.x, y: at.y };
  state.anchored = true;
  state.hopped = true;
}

export interface AttentionInput {
  readonly villager: TilePoint;
  readonly moving: boolean;
  /** The cursor's tile, or undefined when the pointer is not over the village. */
  readonly cursor: TilePoint | undefined;
  readonly mapWidth: number;
  readonly mapHeight: number;
  /** Local clock, for throttling. */
  readonly now: number;
  /** Simulation time, for the hop animation. */
  readonly simNow: number;
}

/**
 * A villager that needs the user walks through the world to stand beside the cursor, hops once
 * when it gets there, and then waits, following politely: only when the cursor has moved a few
 * tiles away, and never more often than the throttle allows. Pure; returns the tile to send it
 * to when a new walk is due.
 */
export function updateAttention(state: AttentionState, input: AttentionInput): TilePoint | undefined {
  let order: TilePoint | undefined;
  if (input.cursor) {
    const side = input.villager.x <= input.cursor.x ? -1 : 1;
    const desired = {
      x: clamp(input.cursor.x + side, 0, input.mapWidth - 1),
      y: clamp(input.cursor.y, 0, input.mapHeight - 1),
    };
    const due = input.now - state.lastSentAt >= ATTENTION_TUNING.throttleMs;
    const reach = state.anchored ? ATTENTION_TUNING.anchoredTiles : ATTENTION_TUNING.followTiles;
    const strayed = state.target === null || chebyshev(desired, state.target) > reach;
    if (strayed && (due || state.target === null)) {
      order = desired;
      state.target = desired;
      state.lastSentAt = input.now;
      state.anchored = false;
    }
  }
  if (!state.hopped && !input.moving && order === undefined && state.target && chebyshev(input.villager, state.target) <= ATTENTION_TUNING.arrivedTiles) {
    state.hopped = true;
    state.hopStartMs = input.simNow;
  }
  return order;
}

function chebyshev(a: TilePoint, b: TilePoint): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}
