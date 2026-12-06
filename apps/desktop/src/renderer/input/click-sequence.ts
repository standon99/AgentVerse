import type { ScreenPoint } from './pointer-source.js';

/** A second click within this long of the first is a double-click (close to the OS default). */
export const DOUBLE_CLICK_MS = 400;
/** ...and within this many pixels of it. */
export const DOUBLE_CLICK_SLOP = 8;

interface LastClick {
  readonly target: string;
  readonly at: ScreenPoint;
  readonly time: number;
}

/**
 * Counts clicks on the same target so a double-click can be told apart without delaying the
 * single click: the first click is reported at once as 1, and a quick second click on the same
 * target as 2. The caller acts on both, so the second action replaces the first. A third click
 * starts over at 1.
 */
export class ClickSequence {
  private last: LastClick | undefined;

  constructor(
    private readonly windowMs = DOUBLE_CLICK_MS,
    private readonly slop = DOUBLE_CLICK_SLOP,
  ) {}

  /** @param target what was clicked, or undefined for empty ground (which breaks a sequence). */
  register(target: string | undefined, at: ScreenPoint, time: number): 1 | 2 {
    const last = this.last;
    if (target === undefined) {
      this.last = undefined;
      return 1;
    }
    const isSecond =
      last !== undefined &&
      last.target === target &&
      time - last.time <= this.windowMs &&
      Math.hypot(at.x - last.at.x, at.y - last.at.y) <= this.slop;
    this.last = isSecond ? undefined : { target, at, time };
    return isSecond ? 2 : 1;
  }

  reset(): void {
    this.last = undefined;
  }
}
