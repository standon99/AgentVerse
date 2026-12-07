import { describe, expect, it } from 'vitest';
import {
  APPEAR_MS,
  BOB_PERIOD_MS,
  BOB_PX,
  MERGE_MS,
  appearPose,
  appearProgress,
  bobOffset,
  drawnGhosts,
  ghostDepth,
  mergePose,
  wanderOffset,
  wanderPoint,
  wanderSchedule,
} from './ghost-motion.js';

describe('wandering', () => {
  it('repeats a seed’s path and varies paths between seeds', () => {
    const path = (seed: number) => Array.from({ length: 20 }, (_, step) => wanderOffset(seed, step * 500));
    expect(path(195)).toEqual(path(195));
    expect(path(195)).not.toEqual(path(196));
  });

  it('picks points within the band and away from the speech bubble, crossing sides every third drift', () => {
    for (let seed = 0; seed < 32; seed++) {
      for (let step = 0; step < 24; step++) {
        const point = wanderPoint(seed, step);
        expect(Math.abs(point.x)).toBeGreaterThanOrEqual(14);
        expect(Math.abs(point.x)).toBeLessThanOrEqual(34);
        expect(point.y).toBeGreaterThanOrEqual(-40);
        expect(point.y).toBeLessThanOrEqual(4);
        expect(Math.abs(point.x) <= 12 && point.y < -30).toBe(false);
      }
      const sides = Array.from({ length: 24 }, (_unused, step) => Math.sign(wanderPoint(seed, step).x));
      const crossings = sides.filter((side, step) => step > 0 && side !== sides[step - 1]).length;
      expect(crossings).toBeGreaterThanOrEqual(7);
      expect(crossings).toBeLessThanOrEqual(8);
    }
  });

  it('drifts and lingers within the duration ranges and faces the direction it travelled', () => {
    for (let seed = 0; seed < 16; seed++) {
      let start = 0;
      for (let step = 0; step < 12; step++) {
        const { driftMs, lingerMs } = wanderSchedule(seed, step);
        expect(driftMs).toBeGreaterThanOrEqual(1400);
        expect(driftMs).toBeLessThanOrEqual(2600);
        expect(lingerMs).toBeGreaterThanOrEqual(300);
        expect(lingerMs).toBeLessThanOrEqual(1200);
        const to = wanderPoint(seed, step + 1);
        const direction = to.x < wanderPoint(seed, step).x ? 'left' : 'right';
        expect(wanderOffset(seed, start + driftMs / 2).direction).toBe(direction);
        expect(wanderOffset(seed, start + driftMs)).toEqual({ ...to, direction });
        expect(wanderOffset(seed, start + driftMs + lingerMs)).toEqual({ ...to, direction });
        start += driftMs + lingerMs;
      }
    }
  });

  it('moves continuously, including when a drift or linger ends', () => {
    for (const seed of [1, 23, 567, 4294967295]) {
      for (let ms = 0; ms < 30000; ms += 16) {
        const before = wanderOffset(seed, ms);
        const after = wanderOffset(seed, ms + 16);
        expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(1.5);
      }
    }
  });

  it('stays at the first point with reduced motion', () => {
    const still = wanderOffset(42, 0, true);
    expect(still).toMatchObject(wanderPoint(42, 0));
    expect(wanderOffset(42, 30000, true)).toEqual(still);
  });
});

describe('appearing', () => {
  const from = { x: 0, y: 0 };
  const to = { x: 32, y: -16 };

  it('starts at the villager, small and invisible, and arrives full size after the appear time', () => {
    expect(appearPose(from, to, 0, false)).toMatchObject({ x: 0, y: 0, alpha: 0 });
    expect(appearPose(from, to, 0, false).scale).toBeLessThan(0.5);
    expect(appearPose(from, to, APPEAR_MS, false)).toEqual({ x: 32, y: -16, scale: 1, alpha: 1 });
    expect(appearPose(from, to, APPEAR_MS * 3, false)).toEqual({ x: 32, y: -16, scale: 1, alpha: 1 });
  });

  it('eases out: most of the way there by half time, never backwards', () => {
    expect(appearProgress(APPEAR_MS / 2, false)).toBeGreaterThan(0.8);
    let last = -1;
    for (let ms = 0; ms <= APPEAR_MS; ms += 20) {
      const t = appearProgress(ms, false);
      expect(t).toBeGreaterThanOrEqual(last);
      last = t;
    }
  });

  it('is already out with reduced motion', () => {
    expect(appearPose(from, to, 0, true)).toEqual({ x: 32, y: -16, scale: 1, alpha: 1 });
  });
});

describe('merging', () => {
  const from = { x: 32, y: 0 };
  const into = { x: 0, y: -12 };

  it('arcs up and into the villager, shrinking and fading, and is gone after the merge time', () => {
    const start = mergePose(from, into, 0, false);
    expect(start).toEqual({ x: 32, y: 0, scale: 1, alpha: 1 });
    const middle = mergePose(from, into, MERGE_MS / 2, false)!;
    // Above the straight line between the two ends: a hop, not a slide.
    expect(middle.y).toBeLessThan((from.y + into.y) / 2 - 8);
    expect(middle.scale).toBeLessThan(1);
    expect(middle.alpha).toBeLessThan(1);
    const late = mergePose(from, into, MERGE_MS - 1, false)!;
    expect(late.x).toBeCloseTo(0, 0);
    expect(late.alpha).toBeLessThan(0.05);
    expect(late.scale).toBeLessThan(0.3);
    expect(mergePose(from, into, MERGE_MS, false)).toBeUndefined();
  });

  it('is gone at once with reduced motion', () => {
    expect(mergePose(from, into, 0, true)).toBeUndefined();
  });
});

describe('bobOffset', () => {
  it('floats between 0 and two whole pixels over one cycle', () => {
    const seen = new Set<number>();
    for (let ms = 0; ms < BOB_PERIOD_MS; ms += 10) {
      const offset = bobOffset(ms, 0, false);
      expect(Number.isInteger(offset)).toBe(true);
      seen.add(offset);
    }
    expect([...seen].sort()).toEqual([0, 1, 2]);
    expect(bobOffset(0, 0, false)).toBe(0);
    expect(bobOffset(BOB_PERIOD_MS / 2, 0, false)).toBe(BOB_PX);
    expect(bobOffset(BOB_PERIOD_MS, 0, false)).toBe(0);
  });

  it('changes value only a few times a cycle, so an idle ghost rides slow frames', () => {
    let changes = 0;
    for (let ms = 10; ms <= BOB_PERIOD_MS; ms += 10) if (bobOffset(ms, 0, false) !== bobOffset(ms - 10, 0, false)) changes++;
    expect(changes).toBe(4);
  });

  it('is still with reduced motion', () => {
    expect(bobOffset(BOB_PERIOD_MS / 2, 0, true)).toBe(0);
  });
});

describe('drawnGhosts', () => {
  it('draws up to three, oldest first, and counts the rest for the badge', () => {
    expect(drawnGhosts([])).toEqual({ drawn: [], extra: 0 });
    expect(drawnGhosts(['a', 'b'])).toEqual({ drawn: ['a', 'b'], extra: 0 });
    expect(drawnGhosts(['a', 'b', 'c'])).toEqual({ drawn: ['a', 'b', 'c'], extra: 0 });
    expect(drawnGhosts(['a', 'b', 'c', 'd', 'e'])).toEqual({ drawn: ['a', 'b', 'c'], extra: 2 });
  });
});

describe('ghostDepth', () => {
  it('sorts just in front of the villager', () => {
    expect(ghostDepth(100)).toBe(100.5);
    expect(ghostDepth(99.6)).toBe(100.5);
  });
});
