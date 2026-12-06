import { describe, expect, it } from 'vitest';
import { GLIDE_MS, SteppedGlide, steppedProgress } from './stepped.js';

describe('steppedProgress', () => {
  it('jumps in equal steps like CSS steps(n, end)', () => {
    expect([0, 29, 30, 59, 60, 89, 90].map((t) => steppedProgress(t, 90, 3))).toEqual([0, 0, 1 / 3, 1 / 3, 2 / 3, 2 / 3, 1]);
  });

  it('is finished at once with no duration', () => {
    expect(steppedProgress(0, 0, 3)).toBe(1);
  });
});

describe('SteppedGlide', () => {
  it('stays put until told to move, then reaches the target in steps', () => {
    const glide = new SteppedGlide({ x: 0, y: 0 });
    expect(glide.at(10)).toEqual({ x: 0, y: 0 });
    glide.moveTo({ x: 30, y: 0 }, 100);
    expect(glide.at(100).x).toBe(0);
    expect(glide.at(100 + GLIDE_MS / 2).x).toBe(10);
    expect(glide.isMoving(110)).toBe(true);
    expect(glide.at(100 + GLIDE_MS).x).toBe(30);
    expect(glide.isMoving(100 + GLIDE_MS)).toBe(false);
  });

  it('starts a new move from where it is, so quick cursor moves never snap back', () => {
    const glide = new SteppedGlide({ x: 0, y: 0 });
    glide.moveTo({ x: 30, y: 0 }, 0);
    const midway = glide.at(60).x;
    expect(midway).toBe(20);
    glide.moveTo({ x: 60, y: 0 }, 60);
    expect(glide.at(60).x).toBe(midway);
    expect(glide.at(60 + GLIDE_MS).x).toBe(60);
  });

  it('jumps when asked to (reduced motion)', () => {
    const glide = new SteppedGlide({ x: 0, y: 0 });
    glide.moveTo({ x: 50, y: 20 }, 5, true);
    expect(glide.at(5)).toEqual({ x: 50, y: 20 });
  });
});
