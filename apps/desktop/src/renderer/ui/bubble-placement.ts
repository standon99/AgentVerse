import type { ScreenPoint } from '../input/pointer-source.js';

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface BubblePlacementInput {
  /** Just above the villager's head: where the bubble's tail points when it sits above. */
  readonly above: ScreenPoint;
  /** Just below the villager's feet (and shadow): where the tail points when it sits below. */
  readonly below: ScreenPoint;
  /** The size the bubble would like: its full content, up to its own maximum. */
  readonly bubble: Size;
  /** The area the bubble may use: the window, less any side panel covering part of it. */
  readonly viewport: Size;
  /** Minimum gap kept between the bubble and the edge of that area. */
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
  /**
   * The tallest the bubble may be on that side. When the full bubble fits this is at least its
   * height; when it does not, the bubble must shrink (its history scrolls) rather than cover the
   * villager.
   */
  readonly maxHeight: number;
}

/** The tail never sits closer than this to a corner, where it would leave the frame. */
const TAIL_INSET = 14;

/**
 * Places a speech bubble so it is fully inside the allowed area and never covers its villager:
 * above the head if the whole bubble fits there, else below the feet if it fits there, else on
 * whichever side has more room, shrunk to that room. Sideways it is centred on the villager and
 * slid in from the edges, with the tail moved along so it still points at the villager.
 */
export function placeBubble(input: BubblePlacementInput): BubblePlacement {
  const { above, below, bubble, viewport, margin, tailGap } = input;
  const roomAbove = Math.max(0, Math.floor(above.y - tailGap - margin));
  const roomBelow = Math.max(0, Math.floor(viewport.height - below.y - tailGap - margin));
  const side = bubble.height <= roomAbove ? 'above' : bubble.height <= roomBelow ? 'below' : roomAbove >= roomBelow ? 'above' : 'below';
  const maxHeight = side === 'above' ? roomAbove : roomBelow;
  const height = Math.min(bubble.height, maxHeight);

  const top = side === 'above' ? above.y - tailGap - height : below.y + tailGap;
  const left = clamp(above.x - bubble.width / 2, margin, viewport.width - margin - bubble.width);
  const tailX = clamp(above.x - left, TAIL_INSET, bubble.width - TAIL_INSET);
  return { left: Math.round(left), top: Math.round(top), side, tailX: Math.round(tailX), maxHeight };
}

/** Like Math.min(max, Math.max(min, value)), but `min` wins when the range is empty. */
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
