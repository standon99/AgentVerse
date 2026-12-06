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

describe('placeBubble', () => {
  it('sits centred above the villager when there is room', () => {
    expect(placeBubble(input())).toEqual({ left: 330, top: 190, side: 'above', tailX: 170 });
  });

  it('flips below a villager near the top of the window', () => {
    const placement = placeBubble(input({ above: { x: 500, y: 60 }, below: { x: 500, y: 120 } }));
    expect(placement.side).toBe('below');
    expect(placement.top).toBe(130);
  });

  it('slides in from the edge and moves the tail to keep pointing at the villager', () => {
    const left = placeBubble(input({ above: { x: 20, y: 400 }, below: { x: 20, y: 460 } }));
    expect(left.left).toBe(8);
    expect(left.tailX).toBe(14);
    const right = placeBubble(input({ above: { x: 900, y: 400 }, below: { x: 900, y: 460 } }));
    expect(right.left).toBe(1000 - 8 - 340);
    expect(right.tailX).toBe(900 - 652);
  });

  it('stays inside a window too short for either side', () => {
    const placement = placeBubble(input({ viewport: { width: 1000, height: 300 }, above: { x: 500, y: 150 }, below: { x: 500, y: 200 } }));
    expect(placement.top).toBeGreaterThanOrEqual(8);
    expect(placement.top + 200).toBeLessThanOrEqual(300 - 8);
  });

  it('pins to the top-left margin when the bubble is larger than the window', () => {
    const placement = placeBubble(input({ viewport: { width: 200, height: 100 } }));
    expect(placement.left).toBe(8);
    expect(placement.top).toBe(8);
  });
});
