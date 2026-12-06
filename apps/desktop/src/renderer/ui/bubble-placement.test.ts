import { describe, expect, it } from 'vitest';
import { placeBubble, type BubblePlacementInput } from './bubble-placement.js';

function input(overrides: Partial<BubblePlacementInput> = {}): BubblePlacementInput {
  return {
    above: { x: 500, y: 400 },
    below: { x: 500, y: 460 },
    bubble: { width: 340, height: 200 },
    viewport: { width: 1000, height: 800 },
    margin: 8,
    tailGap: 10,
    ...overrides,
  };
}

/** True when the bubble's box overlaps the villager, which spans above.y to below.y. */
function coversVillager(top: number, height: number, i: BubblePlacementInput): boolean {
  return top < i.below.y && top + height > i.above.y;
}

describe('placeBubble', () => {
  it('sits centred above the villager when there is room', () => {
    expect(placeBubble(input())).toEqual({ left: 330, top: 190, side: 'above', tailX: 170, maxHeight: 382 });
  });

  it('flips below the feet, not over the sprite, for a villager near the top', () => {
    const i = input({ above: { x: 500, y: 60 }, below: { x: 500, y: 120 } });
    const placement = placeBubble(i);
    expect(placement.side).toBe('below');
    expect(placement.top).toBe(130);
    expect(coversVillager(placement.top, 200, i)).toBe(false);
  });

  it('shrinks rather than covering the villager when neither side has room for all of it', () => {
    const i = input({ viewport: { width: 1000, height: 500 }, above: { x: 500, y: 220 }, below: { x: 500, y: 280 }, bubble: { width: 340, height: 300 } });
    const placement = placeBubble(i);
    expect(placement.side).toBe('above');
    expect(placement.maxHeight).toBe(202);
    expect(placement.top).toBe(8);
    expect(coversVillager(placement.top, placement.maxHeight, i)).toBe(false);
  });

  it('uses the side with more room when shrinking', () => {
    const i = input({ viewport: { width: 1000, height: 500 }, above: { x: 500, y: 150 }, below: { x: 500, y: 210 }, bubble: { width: 340, height: 300 } });
    const placement = placeBubble(i);
    expect(placement.side).toBe('below');
    expect(placement.top).toBe(220);
    expect(placement.top + placement.maxHeight).toBeLessThanOrEqual(500 - 8);
  });

  it('slides in from the edge and moves the tail to keep pointing at the villager', () => {
    const left = placeBubble(input({ above: { x: 20, y: 400 }, below: { x: 20, y: 460 } }));
    expect(left.left).toBe(8);
    expect(left.tailX).toBe(14);
    const right = placeBubble(input({ above: { x: 900, y: 400 }, below: { x: 900, y: 460 } }));
    expect(right.left).toBe(1000 - 8 - 340);
    expect(right.tailX).toBe(900 - 652);
  });

  it('keeps out of an area narrowed by a side panel', () => {
    // A 440 px panel covers the right of a 1000 px window, so only 560 px are allowed.
    const placement = placeBubble(input({ viewport: { width: 560, height: 800 }, above: { x: 500, y: 400 }, below: { x: 500, y: 460 } }));
    expect(placement.left + 340).toBeLessThanOrEqual(560 - 8);
  });
});
