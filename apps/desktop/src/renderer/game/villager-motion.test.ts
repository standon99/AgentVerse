import { describe, expect, it } from 'vitest';
import type { MovementPlan } from '@agent-village/protocol';
import { dominantFacing, VillagerMotion } from './villager-motion.js';

const walk = (steps: [number, number][], startMs = 0, from = { x: 0, y: 0 }): MovementPlan => ({
  startMs,
  from,
  steps: steps.map(([x, y], i) => ({ x, y, atMs: startMs + (i + 1) * 450 })),
});

describe('dominantFacing', () => {
  it('picks the longer axis, horizontal on a tie', () => {
    expect(dominantFacing(2, 1)).toBe('e');
    expect(dominantFacing(-1, 3)).toBe('s');
    expect(dominantFacing(1, 1)).toBe('e');
    expect(dominantFacing(0, -1)).toBe('n');
    expect(dominantFacing(0, 0)).toBeUndefined();
  });
});

describe('VillagerMotion facing', () => {
  it('keeps one direction along a staircase path instead of flickering', () => {
    const motion = new VillagerMotion(0, 0, 's', walk([[1, 0], [1, 1], [2, 1], [2, 2], [3, 2], [3, 3]]));
    const seen = new Set<string>();
    for (let t = 0; t < 2700; t += 50) seen.add(motion.sample(t).facing);
    expect(seen.size).toBe(1);
  });

  it('still turns at a real corner', () => {
    const motion = new VillagerMotion(0, 0, 's', walk([[1, 0], [2, 0], [3, 0], [3, 1], [3, 2], [3, 3], [3, 4]]));
    expect(motion.sample(200).facing).toBe('e');
    expect(motion.sample(6 * 450 - 100).facing).toBe('s');
  });
});

describe('VillagerMotion continuity', () => {
  /** Largest move between two samples a frame apart. */
  function biggestStep(motion: VillagerMotion, from: number, to: number): number {
    let worst = 0;
    let last = { x: motion.sample(from).x, y: motion.sample(from).y };
    for (let t = from + 16; t <= to; t += 16) {
      const s = motion.sample(t);
      worst = Math.max(worst, Math.hypot(s.x - last.x, s.y - last.y));
      last = { x: s.x, y: s.y };
    }
    return worst;
  }

  it('does not jump when a plan arrives after its own start time', () => {
    const motion = new VillagerMotion(0, 0, 's');
    // The plan says it left at 0, but the view hears of it at 300. It is drawn where it stood and
    // joins the plan's timeline gently, then is exactly where the plan says.
    motion.setPlan(walk([[1, 0], [2, 0]]), 300);
    expect(motion.sample(300).x).toBeCloseTo(0);
    expect(biggestStep(motion, 300, 1500)).toBeLessThan(0.06);
    expect(motion.sample(2000)).toMatchObject({ x: 2, moving: false });
  });

  it('does not jump when a walk is replaced mid-way by one starting elsewhere', () => {
    const motion = new VillagerMotion(0, 0, 's', walk([[1, 0], [2, 0]]));
    const before = motion.sample(600);
    const x = before.x;
    motion.setPlan(walk([[1, 1], [1, 2]], 450, { x: 1, y: 0 }), 600);
    expect(motion.sample(600).x).toBeCloseTo(x);
    expect(biggestStep(motion, 600, 1500)).toBeLessThan(0.05);
    expect(motion.sample(5000)).toMatchObject({ x: 1, y: 2, moving: false });
    expect(motion.settling).toBe(false);
  });

  it('is where the plan says after a long gap, with nothing left over from before', () => {
    const motion = new VillagerMotion(0, 0, 's', walk([[1, 0], [2, 0], [3, 0]]));
    expect(motion.sample(60_000)).toMatchObject({ x: 3, y: 0, moving: false });
  });

  it('eases back onto its tile when cut short, walking while it does', () => {
    const motion = new VillagerMotion(0, 0, 's', walk([[1, 0], [2, 0]]));
    motion.stop({ x: 1, y: 0 }, 450, 675);
    const s = motion.sample(700);
    expect(s.moving).toBe(true);
    expect(s.facing).toBe('w');
    expect(motion.sample(3000)).toMatchObject({ x: 1, y: 0, moving: false });
  });
});
