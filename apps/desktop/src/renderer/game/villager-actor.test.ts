import { describe, expect, it } from 'vitest';
import { ACTOR_TUNING, VillagerActor, actorBounds, isOldVillager, type ActorPose, type Vec2 } from './villager-actor.js';

const HOME = { x: 100, y: 100 };
const BOUNDS = { minX: 0, minY: 0, maxX: 400, maxY: 300 };

/** Deterministic pseudo-random sequence. */
function seeded(seed = 1): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function makeActor(random = seeded()): VillagerActor {
  return new VillagerActor({ home: HOME, bounds: BOUNDS, random });
}

/** Advances in 16 ms steps, collecting each pose. */
function run(actor: VillagerActor, ms: number, cursor?: Vec2): ActorPose[] {
  const poses: ActorPose[] = [];
  for (let t = 0; t < ms; t += 16) {
    actor.update(16, cursor);
    poses.push(actor.pose());
  }
  return poses;
}

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

describe('VillagerActor: idle', () => {
  it('pauses first, then wanders, staying near home', () => {
    const actor = makeActor();
    actor.setActivity('idle', false);
    const first = run(actor, ACTOR_TUNING.pauseMinMs - 100);
    expect(first.every((p) => p.animation === 'stand')).toBe(true);

    const later = run(actor, 30_000);
    expect(later.some((p) => p.animation === 'walk')).toBe(true);
    expect(later.some((p) => p.animation === 'stand')).toBe(true);
    for (const pose of later) {
      expect(dist(pose.position, HOME)).toBeLessThanOrEqual(ACTOR_TUNING.wanderRadius + 1);
    }
  });

  it('walks slowly', () => {
    const actor = makeActor();
    actor.setActivity('idle', false);
    const poses = run(actor, 20_000);
    for (let i = 1; i < poses.length; i++) {
      const step = dist(poses[i]!.position, poses[i - 1]!.position);
      expect(step).toBeLessThanOrEqual((ACTOR_TUNING.walkSpeed * 16) / 1000 + 1e-9);
    }
  });

  it('bobs while standing', () => {
    const actor = makeActor();
    actor.setActivity('idle', false);
    const lifts = new Set(run(actor, 1400).map((p) => p.lift));
    expect(lifts).toEqual(new Set([0, 1]));
  });

  it('uses both walk frames', () => {
    const actor = makeActor();
    actor.setActivity('idle', false);
    const frames = new Set(run(actor, 20_000).filter((p) => p.animation === 'walk').map((p) => p.frame));
    expect(frames).toEqual(new Set([0, 1]));
  });
});

describe('VillagerActor: working', () => {
  it('stays in place with a small wobble', () => {
    const actor = makeActor();
    actor.setActivity('working', false);
    const poses = run(actor, 3000, { x: 300, y: 200 });
    expect(poses.every((p) => p.animation === 'busy')).toBe(true);
    expect(poses.every((p) => p.position.x === HOME.x && p.position.y === HOME.y)).toBe(true);
    const wobbles = new Set(poses.map((p) => p.wobble));
    expect([...wobbles].every((w) => Math.abs(w) <= 1)).toBe(true);
    expect(wobbles.size).toBeGreaterThan(1);
  });
});

describe('VillagerActor: wants attention', () => {
  const cursor = { x: 200, y: 150 };

  it('runs to the cursor, hops exactly once, then waits beside it', () => {
    const actor = makeActor();
    actor.setActivity('waiting-approval', false);
    const poses = run(actor, 10_000, cursor);

    expect(poses[0]?.animation).toBe('run');
    const hopStarts = poses.filter((p, i) => p.animation === 'hop' && poses[i - 1]?.animation !== 'hop');
    expect(hopStarts).toHaveLength(1);
    expect(Math.max(...poses.map((p) => p.lift))).toBe(ACTOR_TUNING.hopHeight);

    const last = poses.at(-1)!;
    expect(last.animation).toBe('stand');
    expect(last.position.x).toBe(cursor.x - ACTOR_TUNING.politeGap);
    expect(last.position.y).toBe(cursor.y + ACTOR_TUNING.politeDrop);
    expect(last.facing).toBe('right');
  });

  it('runs faster than it walks', () => {
    const actor = makeActor();
    actor.setActivity('has-result', false);
    actor.update(100, cursor);
    expect(dist(actor.pose().position, HOME)).toBeCloseTo((ACTOR_TUNING.runSpeed * 100) / 1000);
  });

  it('follows the cursor at a polite distance without hopping again', () => {
    const actor = makeActor();
    actor.setActivity('has-result', false);
    run(actor, 5000, cursor);

    // A small cursor movement is tolerated.
    const nearby = { x: cursor.x + 10, y: cursor.y };
    const still = run(actor, 1000, nearby);
    expect(still.every((p) => p.animation === 'stand')).toBe(true);

    // A large one is followed, but there is no second hop.
    const far = { x: 350, y: 250 };
    const follow = run(actor, 5000, far);
    expect(follow.some((p) => p.animation === 'run')).toBe(true);
    expect(follow.some((p) => p.animation === 'hop')).toBe(false);
    const last = follow.at(-1)!;
    expect(dist(last.position, far)).toBeLessThanOrEqual(ACTOR_TUNING.followDistance);
    expect(dist(last.position, far)).toBeGreaterThanOrEqual(ACTOR_TUNING.politeGap - 1);
  });

  it('waits in place when the cursor is not over the village', () => {
    const actor = makeActor();
    actor.setActivity('waiting-approval', false);
    const poses = run(actor, 2000, undefined);
    expect(poses.every((p) => p.position.x === HOME.x && p.position.y === HOME.y)).toBe(true);
  });

  it('does not hop again when going straight from one reason to another', () => {
    const actor = makeActor();
    actor.setActivity('waiting-approval', false);
    run(actor, 5000, cursor);
    actor.setActivity('has-result', false);
    expect(run(actor, 3000, cursor).some((p) => p.animation === 'hop')).toBe(false);
  });

  it('hops again for a new request after working in between', () => {
    const actor = makeActor();
    actor.setActivity('waiting-approval', false);
    run(actor, 5000, cursor);
    actor.setActivity('working', false);
    run(actor, 500, cursor);
    actor.setActivity('has-result', false);
    const poses = run(actor, 5000, { x: 300, y: 250 });
    expect(poses.some((p) => p.animation === 'hop')).toBe(true);
  });

  it('stays inside the world bounds', () => {
    const actor = makeActor();
    actor.setActivity('waiting-approval', false);
    const poses = run(actor, 10_000, { x: 2, y: 299 });
    const last = poses.at(-1)!;
    expect(last.position.x).toBeGreaterThanOrEqual(BOUNDS.minX);
    expect(last.position.y).toBeLessThanOrEqual(BOUNDS.maxY);
  });
});

describe('VillagerActor: dormant', () => {
  it('sleeps in place with the sleep marker', () => {
    const actor = makeActor();
    actor.setActivity('dormant', false);
    const poses = run(actor, 3000, { x: 10, y: 10 });
    expect(poses.every((p) => p.animation === 'sleep' && p.showSleep && !p.showOld)).toBe(true);
    expect(poses.every((p) => p.position.x === HOME.x)).toBe(true);
  });

  it('shows the old marker only when told the villager is old', () => {
    const actor = makeActor();
    actor.setActivity('dormant', true);
    expect(actor.pose().showOld).toBe(true);
    actor.setActivity('idle', true);
    expect(actor.pose().showOld).toBe(false);
  });

  it('wakes into idle wandering', () => {
    const actor = makeActor();
    actor.setActivity('dormant', false);
    actor.setActivity('idle', false);
    expect(actor.pose().showSleep).toBe(false);
    expect(run(actor, 30_000).some((p) => p.animation === 'walk')).toBe(true);
  });
});

describe('isOldVillager', () => {
  const now = new Date('2026-12-05T00:00:00Z');
  it('is old after fourteen days', () => {
    expect(isOldVillager('2026-11-20T00:00:00Z', now)).toBe(true);
    expect(isOldVillager('2026-11-22T00:00:00Z', now)).toBe(false);
  });
  it('treats an unreadable date as not old', () => {
    expect(isOldVillager('not a date', now)).toBe(false);
  });
});

describe('actorBounds', () => {
  it('covers the sprite above the feet and follows the hop', () => {
    const actor = makeActor();
    actor.setActivity('dormant', false);
    const bounds = actorBounds(actor.pose());
    expect(bounds).toEqual({ minX: 94, maxX: 106, minY: 84, maxY: 100 });
  });
});
