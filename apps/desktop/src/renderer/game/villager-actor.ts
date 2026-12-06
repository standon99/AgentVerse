import type { VillagerActivity } from '@agent-village/protocol';

/** World coordinates are art pixels: one unit is one pixel of the sprite at zoom 1. */
export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export interface WorldBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export type ActorAnimation = 'stand' | 'walk' | 'run' | 'busy' | 'hop' | 'sleep';

/** Everything the scene needs to draw a villager for one frame. */
export interface ActorPose {
  /** Where the feet touch the ground. */
  readonly position: Vec2;
  readonly facing: 'left' | 'right';
  readonly animation: ActorAnimation;
  /** Which of the two frames of the animation to show. */
  readonly frame: 0 | 1;
  /** Pixels the body is raised above the ground (bob or hop). */
  readonly lift: number;
  /** Pixels the body is shifted sideways (the busy wobble). */
  readonly wobble: number;
  readonly showSleep: boolean;
  readonly showOld: boolean;
}

/** A dormant villager untouched for this long gets the "old" marker. */
export const OLD_VILLAGER_AFTER_MS = 14 * 24 * 60 * 60 * 1000;

export function isOldVillager(lastActiveAt: string, now: Date): boolean {
  const last = Date.parse(lastActiveAt);
  return Number.isFinite(last) && now.getTime() - last > OLD_VILLAGER_AFTER_MS;
}

/** Tunables, in world pixels and milliseconds. Exported for tests. */
export const ACTOR_TUNING = {
  wanderRadius: 40,
  walkSpeed: 14,
  runSpeed: 70,
  pauseMinMs: 1500,
  pauseMaxMs: 4500,
  /** Horizontal gap kept between the villager and the cursor. */
  politeGap: 14,
  /** Feet sit slightly below the cursor so the villager stands beside it, not under it. */
  politeDrop: 8,
  /** How far the cursor may wander before the villager follows. */
  followDistance: 36,
  hopMs: 450,
  hopHeight: 8,
  walkFrameMs: 180,
  runFrameMs: 110,
  bobFrameMs: 600,
  busyFrameMs: 200,
  busyWobblePeriodMs: 400,
  sleepFrameMs: 900,
} as const;

type Mode =
  | { readonly kind: 'idle-pause'; remainingMs: number }
  | { readonly kind: 'idle-walk'; readonly target: Vec2 }
  | { readonly kind: 'busy' }
  | { readonly kind: 'attention'; phase: 'approach' | 'hop' | 'wait'; hopped: boolean; hopElapsedMs: number }
  | { readonly kind: 'asleep' };

export interface VillagerActorOptions {
  readonly home: Vec2;
  readonly bounds: WorldBounds;
  /** Returns a number in [0, 1). Injected so behaviour is reproducible in tests. */
  readonly random: () => number;
}

/**
 * Decides where a villager is and how it moves, from elapsed time and its activity. Pure game
 * logic with no rendering or DOM, so it is unit tested and reusable by any renderer.
 *
 * - idle: wanders slowly to random nearby points, pausing between.
 * - working: stays put with a small busy wobble.
 * - waiting-approval / has-result: runs to the cursor, hops once, then waits beside it and
 *   follows at a polite distance if the cursor moves away. It never hops again until its
 *   activity changes.
 * - dormant: still, asleep; plus an "old" marker when it has not been used for a long time.
 */
export class VillagerActor {
  private position: Vec2;
  private facing: 'left' | 'right' = 'right';
  private activity: VillagerActivity | undefined;
  private old = false;
  private mode: Mode = { kind: 'asleep' };
  private clockMs = 0;
  private moving: 'walk' | 'run' | undefined;

  constructor(private readonly options: VillagerActorOptions) {
    this.position = clamp(options.home, options.bounds);
  }

  /** Call whenever the villager's state may have changed; only real changes reset behaviour. */
  setActivity(activity: VillagerActivity, old: boolean): void {
    this.old = old;
    if (activity === this.activity) {
      return;
    }
    const current = this.mode;
    this.activity = activity;
    switch (activity) {
      case 'idle':
        this.mode = { kind: 'idle-pause', remainingMs: this.randomPause() };
        break;
      case 'working':
        this.mode = { kind: 'busy' };
        break;
      case 'waiting-approval':
      case 'has-result':
        // Going straight from asking to reporting keeps the villager beside the cursor
        // instead of making it hop a second time.
        this.mode =
          current.kind === 'attention'
            ? { kind: 'attention', phase: 'wait', hopped: true, hopElapsedMs: 0 }
            : { kind: 'attention', phase: 'approach', hopped: false, hopElapsedMs: 0 };
        break;
      case 'dormant':
        this.mode = { kind: 'asleep' };
        break;
    }
  }

  /**
   * Advances time.
   * @param cursor the pointer in world coordinates, or undefined when it is not over the village.
   */
  update(deltaMs: number, cursor: Vec2 | undefined): void {
    this.clockMs += deltaMs;
    this.moving = undefined;
    const mode = this.mode;
    switch (mode.kind) {
      case 'idle-pause':
        mode.remainingMs -= deltaMs;
        if (mode.remainingMs <= 0) {
          this.mode = { kind: 'idle-walk', target: this.randomWanderTarget() };
        }
        return;
      case 'idle-walk':
        if (this.moveTowards(mode.target, ACTOR_TUNING.walkSpeed, deltaMs, 'walk')) {
          this.mode = { kind: 'idle-pause', remainingMs: this.randomPause() };
        }
        return;
      case 'attention':
        this.updateAttention(mode, deltaMs, cursor);
        return;
      case 'busy':
      case 'asleep':
        return;
    }
  }

  pose(): ActorPose {
    const t = this.clockMs;
    const base = { position: this.position, facing: this.facing, showSleep: false, showOld: false, lift: 0, wobble: 0 };
    const mode = this.mode;
    if (mode.kind === 'asleep') {
      return { ...base, animation: 'sleep', frame: cycle(t, ACTOR_TUNING.sleepFrameMs), showSleep: true, showOld: this.old };
    }
    if (mode.kind === 'busy') {
      const wobble = Math.round(Math.sin((t / ACTOR_TUNING.busyWobblePeriodMs) * Math.PI * 2));
      return { ...base, animation: 'busy', frame: cycle(t, ACTOR_TUNING.busyFrameMs), wobble };
    }
    if (mode.kind === 'attention' && mode.phase === 'hop') {
      const progress = Math.min(1, mode.hopElapsedMs / ACTOR_TUNING.hopMs);
      return { ...base, animation: 'hop', frame: 0, lift: Math.round(Math.sin(progress * Math.PI) * ACTOR_TUNING.hopHeight) };
    }
    if (this.moving === 'run') {
      return { ...base, animation: 'run', frame: cycle(t, ACTOR_TUNING.runFrameMs) };
    }
    if (this.moving === 'walk') {
      return { ...base, animation: 'walk', frame: cycle(t, ACTOR_TUNING.walkFrameMs) };
    }
    const frame = cycle(t, ACTOR_TUNING.bobFrameMs);
    return { ...base, animation: 'stand', frame, lift: frame };
  }

  private updateAttention(mode: Extract<Mode, { kind: 'attention' }>, deltaMs: number, cursor: Vec2 | undefined): void {
    if (mode.phase === 'hop') {
      mode.hopElapsedMs += deltaMs;
      if (mode.hopElapsedMs >= ACTOR_TUNING.hopMs) {
        mode.hopped = true;
        mode.phase = 'wait';
      }
      return;
    }
    if (!cursor) {
      // Nowhere to go: wait where it is until the pointer comes back.
      return;
    }
    const target = this.besideCursor(cursor);
    if (mode.phase === 'wait') {
      if (distance(this.position, target) <= ACTOR_TUNING.followDistance) {
        this.faceTowards(cursor);
        return;
      }
      mode.phase = 'approach';
    }
    if (this.moveTowards(target, ACTOR_TUNING.runSpeed, deltaMs, 'run')) {
      this.faceTowards(cursor);
      if (mode.hopped) {
        mode.phase = 'wait';
      } else {
        mode.phase = 'hop';
        mode.hopElapsedMs = 0;
      }
    }
  }

  /** A spot to the side of the cursor, on whichever side the villager is already. */
  private besideCursor(cursor: Vec2): Vec2 {
    const side = this.position.x <= cursor.x ? -1 : 1;
    return clamp({ x: cursor.x + side * ACTOR_TUNING.politeGap, y: cursor.y + ACTOR_TUNING.politeDrop }, this.options.bounds);
  }

  /** Moves at `speed` px/s; returns true once the target is reached. */
  private moveTowards(target: Vec2, speed: number, deltaMs: number, gait: 'walk' | 'run'): boolean {
    const dx = target.x - this.position.x;
    const dy = target.y - this.position.y;
    const remaining = Math.hypot(dx, dy);
    const step = (speed * deltaMs) / 1000;
    if (remaining <= step) {
      this.position = target;
      return true;
    }
    this.position = { x: this.position.x + (dx / remaining) * step, y: this.position.y + (dy / remaining) * step };
    if (Math.abs(dx) > 0.01) {
      this.facing = dx < 0 ? 'left' : 'right';
    }
    this.moving = gait;
    return false;
  }

  private faceTowards(point: Vec2): void {
    if (point.x !== this.position.x) {
      this.facing = point.x < this.position.x ? 'left' : 'right';
    }
  }

  private randomPause(): number {
    const { pauseMinMs, pauseMaxMs } = ACTOR_TUNING;
    return pauseMinMs + this.options.random() * (pauseMaxMs - pauseMinMs);
  }

  private randomWanderTarget(): Vec2 {
    const angle = this.options.random() * Math.PI * 2;
    const radius = this.options.random() * ACTOR_TUNING.wanderRadius;
    const { home, bounds } = this.options;
    return clamp({ x: Math.round(home.x + Math.cos(angle) * radius), y: Math.round(home.y + Math.sin(angle) * radius) }, bounds);
  }
}

/** Screen-independent box around a pose, for hit testing. Sprites are 12 by 16 pixels. */
export const ACTOR_SIZE = { width: 12, height: 16 } as const;

export function actorBounds(pose: ActorPose): WorldBounds {
  const { x, y } = pose.position;
  return {
    minX: x - ACTOR_SIZE.width / 2,
    maxX: x + ACTOR_SIZE.width / 2,
    minY: y - ACTOR_SIZE.height - pose.lift,
    maxY: y - pose.lift,
  };
}

function cycle(timeMs: number, periodMs: number): 0 | 1 {
  return Math.floor(timeMs / periodMs) % 2 === 0 ? 0 : 1;
}

function distance(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function clamp(point: Vec2, bounds: WorldBounds): Vec2 {
  return {
    x: Math.min(bounds.maxX, Math.max(bounds.minX, point.x)),
    y: Math.min(bounds.maxY, Math.max(bounds.minY, point.y)),
  };
}
