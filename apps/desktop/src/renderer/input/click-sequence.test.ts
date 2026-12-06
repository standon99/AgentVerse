import { describe, expect, it } from 'vitest';
import { ClickSequence, DOUBLE_CLICK_MS } from './click-sequence.js';

const P = { x: 100, y: 100 };

describe('ClickSequence', () => {
  it('reports the first click at once and a quick second click on the same target as a double', () => {
    const clicks = new ClickSequence();
    expect(clicks.register('pip', P, 0)).toBe(1);
    expect(clicks.register('pip', { x: 103, y: 101 }, 250)).toBe(2);
  });

  it('starts over after a double, so a third click is a single again', () => {
    const clicks = new ClickSequence();
    clicks.register('pip', P, 0);
    clicks.register('pip', P, 100);
    expect(clicks.register('pip', P, 200)).toBe(1);
  });

  it('does not pair clicks that are too slow, too far apart or on different targets', () => {
    const slow = new ClickSequence();
    slow.register('pip', P, 0);
    expect(slow.register('pip', P, DOUBLE_CLICK_MS + 1)).toBe(1);

    const far = new ClickSequence();
    far.register('pip', P, 0);
    expect(far.register('pip', { x: 140, y: 100 }, 100)).toBe(1);

    const other = new ClickSequence();
    other.register('pip', P, 0);
    expect(other.register('bramble', P, 100)).toBe(1);
  });

  it('breaks a sequence on a click on empty ground', () => {
    const clicks = new ClickSequence();
    clicks.register('pip', P, 0);
    clicks.register(undefined, P, 50);
    expect(clicks.register('pip', P, 100)).toBe(1);
  });
});
