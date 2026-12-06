import type { ScreenPoint } from '../input/pointer-source.js';

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface BubblePlacementInput {
  /** Just above the villager's head: where the bubble's tail points when it sits above. */
  readonly above: ScreenPoint;
  /** Just below the villager's feet: where the tail points when the bubble has to sit below. */
  readonly below: ScreenPoint;
  readonly bubble: Size;
  readonly viewport: Size;
  /** Minimum gap kept between the bubble and the window edge. */
  readonly margin: number;
  /** Room left between the bubble's body and the villager for the tail. */
  readonly tailGap: number;
}

export interface BubblePlacement {
  /** Top-left of the bubble, in whole screen pixels. */
  readonly left: number;
  readonly top: number;
  readonly side: 'above' | 'below';
  /** Where the tail sits along the bubble's edge, from its left side. */
  readonly tailX: number;
}

/** The tail never sits closer than this to a corner, where it would leave the rounded border. */
const TAIL_INSET = 14;

/**
 * Places a speech bubble so it is fully inside the window: above the villager if it fits, else
 * below it, else on whichever side has more room (and then clamped, covering the villager rather
 * than leaving the window). Sideways it is centred on the villager and slid in from the edges,
 * with the tail moved along so it still points at the villager.
 */
export function placeBubble(input: BubblePlacementInput): BubblePlacement {
  const { above, below, bubble, viewport, margin, tailGap } = input;
  const roomAbove = above.y - tailGap - margin;
  const roomBelow = viewport.height - below.y - tailGap - margin;
  const side = bubble.height <= roomAbove ? 'above' : bubble.height <= roomBelow ? 'below' : roomAbove >= roomBelow ? 'above' : 'below';

  const preferredTop = side === 'above' ? above.y - tailGap - bubble.height : below.y + tailGap;
  const top = clamp(preferredTop, margin, viewport.height - margin - bubble.height);
  const left = clamp(above.x - bubble.width / 2, margin, viewport.width - margin - bubble.width);
  const tailX = clamp(above.x - left, TAIL_INSET, bubble.width - TAIL_INSET);
  return { left: Math.round(left), top: Math.round(top), side, tailX: Math.round(tailX) };
}

/** Like Math.min(max, Math.max(min, value)), but `min` wins when the range is empty. */
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
