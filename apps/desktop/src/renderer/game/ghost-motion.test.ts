import { describe, expect, it } from 'vitest';
import {
  APPEAR_MS,
  BOB_PERIOD_MS,
  BOB_PX,
  FOLLOW_DISTANCE,
  MERGE_MS,
  appearPose,
  appearProgress,
  bobOffset,
  drawnGhosts,
  easeToward,
  followTargets,
  ghostDepth,
  isSettled,
  mergePose,
  pointBack,
  recordTrail,
} from './ghost-motion.js';
import type { Vec2 } from './world-geometry.js';

const close = (a: Vec2, b: Vec2): void => {
  expect(a.x, `x of ${JSON.stringify(a)} vs ${JSON.stringify(b)}`).toBeCloseTo(b.x, 5);
  expect(a.y, `y of ${JSON.stringify(a)} vs ${JSON.stringify(b)}`).toBeCloseTo(b.y, 5);
};

/** A villager that walked east along y = 100 from x = 0 to x = `to`, two pixels a frame. */
function walkedEast(to: number): Vec2[] {
  const trail: Vec2[] = [];
  for (let x = 0; x <= to; x += 2) recordTrail(trail, { x, y: 100 });
  return trail;
}

describe('recordTrail', () => {
  it('keeps the newest point first, skips tiny moves and trims what no ghost needs', () => {
    const trail = walkedEast(200);
    expect(trail[0]).toEqual({ x: 200, y: 100 });
    recordTrail(trail, { x: 201, y: 100 });
    expect(trail[0]).toEqual({ x: 200, y: 100 });
    const oldest = trail.at(-1) as Vec2;
    expect(200 - oldest.x).toBeGreaterThanOrEqual(FOLLOW_DISTANCE + 10);
    expect(200 - oldest.x).toBeLessThan(FOLLOW_DISTANCE + 12 + 16 + 4);
  });

  it('starts again after a jump, such as being put down elsewhere', () => {
    const trail = walkedEast(100);
    recordTrail(trail, { x: 500, y: 500 });
    expect(trail).toEqual([{ x: 500, y: 500 }]);
  });
});

describe('pointBack and followTargets', () => {
  it('puts the first ghost a little back along where the villager walked, and out to one side', () => {
    const trail = walkedEast(200);
    close(pointBack({ x: 200, y: 100 }, trail, FOLLOW_DISTANCE, 'e'), { x: 200 - FOLLOW_DISTANCE, y: 100 });
    const first = followTargets({ x: 200, y: 100 }, trail, 'e', 1)[0] as Vec2;
    expect(first.x).toBeCloseTo(200 - FOLLOW_DISTANCE);
    expect(Math.abs(first.y - 100)).toBeGreaterThan(16);
  });

  it('never floats a ghost straight above a villager who stands facing you, where its speech bubble is', () => {
    for (const target of followTargets({ x: 50, y: 50 }, [], 's', 3)) {
      expect(Math.abs(target.x - 50)).toBeGreaterThan(16);
      expect(target.y).toBeLessThanOrEqual(50);
    }
  });

  it('follows the path round a corner rather than cutting across', () => {
    const trail: Vec2[] = [];
    for (let x = 0; x <= 100; x += 2) recordTrail(trail, { x, y: 0 });
    for (let y = 2; y <= 20; y += 2) recordTrail(trail, { x: 100, y });
    // Twenty pixels down, then twelve back along the eastward leg.
    close(pointBack({ x: 100, y: 20 }, trail, 32, 's'), { x: 88, y: 0 });
  });

  it('stands behind the facing when there is no trail, and continues past a short one', () => {
    close(pointBack({ x: 50, y: 50 }, [], FOLLOW_DISTANCE, 's'), { x: 50, y: 50 - FOLLOW_DISTANCE });
    close(pointBack({ x: 50, y: 50 }, [], FOLLOW_DISTANCE, 'w'), { x: 50 + FOLLOW_DISTANCE, y: 50 });
    // Walked ten pixels north: the rest of the tile continues south, the way it came.
    close(pointBack({ x: 50, y: 40 }, [{ x: 50, y: 40 }, { x: 50, y: 50 }], FOLLOW_DISTANCE, 'n'), { x: 50, y: 40 + FOLLOW_DISTANCE });
  });

  it('puts the second ghost on the other side and the third further out and further back', () => {
    const feet = { x: 200, y: 100 };
    const [first, second, third] = followTargets(feet, walkedEast(200), 'e', 3) as [Vec2, Vec2, Vec2];
    expect(second.x).toBeCloseTo(first.x);
    expect(Math.sign(second.y - 100)).toBe(-Math.sign(first.y - 100));
    expect(third.x).toBeLessThan(first.x);
    expect(Math.abs(third.y - 100)).toBeGreaterThan(Math.abs(first.y - 100));
  });
});

describe('easeToward', () => {
  it('lags behind and catches up without overshooting', () => {
    let at: Vec2 = { x: 0, y: 0 };
    const target = { x: 32, y: 0 };
    at = easeToward(at, target, 16, false);
    expect(at.x).toBeGreaterThan(0);
    expect(at.x).toBeLessThan(8);
    for (let i = 0; i < 200 && !isSettled(at, target); i++) {
      at = easeToward(at, target, 16, false);
      expect(at.x).toBeLessThanOrEqual(32);
    }
    expect(at).toEqual(target);
  });

  it('does not depend on the frame rate', () => {
    const target = { x: 100, y: 0 };
    let fine: Vec2 = { x: 0, y: 0 };
    for (let i = 0; i < 10; i++) fine = easeToward(fine, target, 10, false);
    const coarse = easeToward({ x: 0, y: 0 }, target, 100, false);
    expect(fine.x).toBeCloseTo(coarse.x, 5);
  });

  it('snaps with reduced motion', () => {
    expect(easeToward({ x: 0, y: 0 }, { x: 40, y: 9 }, 16, true)).toEqual({ x: 40, y: 9 });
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
  it('sorts behind the villager when above it on screen, in front when below, just behind when level', () => {
    expect(ghostDepth(68, 100)).toBeLessThan(100);
    expect(ghostDepth(120, 100)).toBeGreaterThan(100);
    expect(ghostDepth(100.2, 100)).toBe(99.5);
  });
});
