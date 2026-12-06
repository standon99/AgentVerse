/**
 * Stepped motion for things drawn in the world, matching the theme's `steps()` easing for the
 * panels: a move happens in a few equal jumps rather than a smooth slide, which is the pixel-art
 * look and also needs no sub-pixel positions.
 */

/** How long the ghost takes to catch up with the cursor when it moves to another tile. */
export const GLIDE_MS = 90;
/** Number of jumps in a glide. */
export const GLIDE_STEPS = 3;
/** How long a ghost or highlight takes to appear, in the same stepped way. */
export const POP_MS = 120;
export const POP_STEPS = 3;

/** CSS `steps(n, end)`: how far along (0 to 1) a transition is after `elapsedMs`. */
export function steppedProgress(elapsedMs: number, durationMs: number, steps: number): number {
  if (durationMs <= 0 || steps <= 0 || elapsedMs >= durationMs) return 1;
  if (elapsedMs <= 0) return 0;
  return Math.floor((elapsedMs / durationMs) * steps) / steps;
}

export interface Vec {
  readonly x: number;
  readonly y: number;
}

/**
 * A point that glides in steps to wherever it is told to go. Asking for a new target while one is
 * under way starts from where it now is, so rapid cursor moves never snap back.
 */
export class SteppedGlide {
  private from: Vec;
  private to: Vec;
  private startedAt = 0;

  constructor(
    start: Vec,
    private readonly durationMs = GLIDE_MS,
    private readonly steps = GLIDE_STEPS,
  ) {
    this.from = start;
    this.to = start;
  }

  /** Where the point is at `nowMs`. */
  at(nowMs: number): Vec {
    const t = steppedProgress(nowMs - this.startedAt, this.durationMs, this.steps);
    return { x: this.from.x + (this.to.x - this.from.x) * t, y: this.from.y + (this.to.y - this.from.y) * t };
  }

  /** Heads for `target`; `instant` jumps there (reduced motion, or a first appearance). */
  moveTo(target: Vec, nowMs: number, instant = false): void {
    if (target.x === this.to.x && target.y === this.to.y) return;
    this.from = instant ? target : this.at(nowMs);
    this.to = target;
    this.startedAt = nowMs;
  }

  /** Whether it has not yet arrived, so the loop must keep drawing. */
  isMoving(nowMs: number): boolean {
    return nowMs - this.startedAt < this.durationMs && (this.from.x !== this.to.x || this.from.y !== this.to.y);
  }
}
