import type { SheetDirection } from '../art/manifest.js';
import { TILE_PX, type Vec2 } from './world-geometry.js';

/**
 * How a subagent's ghost moves: where it floats behind its villager, how it eases there, and the
 * curves of its appearing out of the villager and hopping back in. Pure functions of positions
 * and elapsed time, so the scene only draws what these say.
 */

/** The ghost's look relative to its villager's sprite. */
export const GHOST_SCALE = 0.85;
export const GHOST_ALPHA = 0.5;
/** A cool white-blue, multiplied into the villager's colours. */
export const GHOST_TINT = 0x86b4ff;
/**
 * A second copy of the sprite is added on top as light, which lifts the ghost toward a pale glow:
 * a tint alone can only darken, and a see-through villager over grass just looks green.
 */
export const GHOST_GLOW_TINT = 0x7fb0f0;
export const GHOST_GLOW_ALPHA = 0.8;
/** At most this many ghosts are drawn per villager; the last drawn one carries a "+N" badge for the rest. */
export const MAX_DRAWN_GHOSTS = 3;

export const APPEAR_MS = 400;
export const MERGE_MS = 450;
export const BOB_PERIOD_MS = 1600;
/** Total travel of the floating bob, in world pixels. */
export const BOB_PX = 2;
/** How high the hop into the villager arcs, in world pixels. */
const HOP_HEIGHT = 14;
/** The size a ghost starts at as it slips out, as a share of its full size. */
const APPEAR_START_SCALE = 0.3;
/** The size it shrinks to by the end of its hop. */
const MERGE_END_SCALE = 0.25;

/**
 * Where the ghosts float: a little behind the villager along where it walked, and out to its
 * sides. Never straight behind: for a villager standing and facing you that is above its head,
 * under its speech bubble.
 */
export const FOLLOW_DISTANCE = 10;
/** How far back and to which side each drawn ghost floats, in world pixels. */
const SPOTS: readonly { readonly back: number; readonly side: number }[] = [
  { back: FOLLOW_DISTANCE, side: -24 },
  { back: FOLLOW_DISTANCE, side: 24 },
  { back: FOLLOW_DISTANCE + 12, side: -44 },
];
const FAN_BACK = 12;
/** Time constant of the follow easing: about two thirds of the way there after this long. */
export const FOLLOW_EASE_MS = 160;
/** Closer than this to its spot, in world pixels, a ghost counts as there. */
const SETTLED_PX = 0.5;

/** Feet positions closer than this to the last one recorded are not worth a trail point. */
const TRAIL_STEP = 2;
/** A jump longer than this (put down somewhere, placed afresh) starts the trail again. */
const TRAIL_JUMP = 2 * TILE_PX;
/** The trail keeps enough path for the furthest ghost and a little more. */
const TRAIL_LENGTH = FOLLOW_DISTANCE + FAN_BACK + TILE_PX / 2;

/** One step behind someone facing each way, as a unit vector (screen y grows downward). */
const BEHIND: Readonly<Record<SheetDirection, Vec2>> = {
  n: { x: 0, y: 1 },
  s: { x: 0, y: -1 },
  e: { x: -1, y: 0 },
  w: { x: 1, y: 0 },
};

/** Where a ghost is drawn this frame: its feet, and its size and opacity as shares of the full ghost's. */
export interface GhostPose {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly alpha: number;
}

/**
 * Adds the villager's feet to its trail, newest first, and trims the trail to the length the
 * ghosts need. A big jump clears the trail, so ghosts do not trace a line across the map.
 */
export function recordTrail(trail: Vec2[], feet: Vec2): void {
  const newest = trail[0];
  if (newest !== undefined) {
    const step = Math.hypot(feet.x - newest.x, feet.y - newest.y);
    if (step < TRAIL_STEP) return;
    if (step > TRAIL_JUMP) trail.length = 0;
  }
  trail.unshift({ x: feet.x, y: feet.y });
  let length = 0;
  for (let i = 1; i < trail.length; i++) {
    const a = trail[i - 1] as Vec2;
    const b = trail[i] as Vec2;
    length += Math.hypot(b.x - a.x, b.y - a.y);
    if (length >= TRAIL_LENGTH) {
      trail.length = i + 1;
      return;
    }
  }
}

/**
 * The point `distance` pixels back from `feet` along the trail. Past the trail's end it carries
 * on in the direction the trail was heading, or behind the villager's facing when there is no
 * trail at all, so a ghost's spot never jumps as the trail grows.
 */
export function pointBack(feet: Vec2, trail: readonly Vec2[], distance: number, facing: SheetDirection): Vec2 {
  let previous = feet;
  let remaining = distance;
  let direction = BEHIND[facing];
  for (const point of trail) {
    const dx = point.x - previous.x;
    const dy = point.y - previous.y;
    const segment = Math.hypot(dx, dy);
    if (segment <= 1e-6) continue;
    if (segment >= remaining) {
      const t = remaining / segment;
      return { x: previous.x + dx * t, y: previous.y + dy * t };
    }
    remaining -= segment;
    direction = { x: dx / segment, y: dy / segment };
    previous = point;
  }
  return { x: previous.x + direction.x * remaining, y: previous.y + direction.y * remaining };
}

/**
 * Where each of `count` ghosts wants to float: the first two on either side of the villager, a
 * little behind it along its trail, and the third further out and further back.
 */
export function followTargets(feet: Vec2, trail: readonly Vec2[], facing: SheetDirection, count: number): Vec2[] {
  const targets: Vec2[] = [];
  for (let i = 0; i < count; i++) {
    const { back, side } = SPOTS[Math.min(i, SPOTS.length - 1)] as { back: number; side: number };
    const anchor = pointBack(feet, trail, back, facing);
    const dx = anchor.x - feet.x;
    const dy = anchor.y - feet.y;
    const size = Math.hypot(dx, dy);
    const along = size > 1e-6 ? { x: dx / size, y: dy / size } : BEHIND[facing];
    targets.push({ x: anchor.x - along.y * side, y: anchor.y + along.x * side });
  }
  return targets;
}

/**
 * Moves a ghost part of the way to its spot, so it lags behind and catches up rather than
 * snapping. Frame-rate independent. With reduced motion it is simply there.
 */
export function easeToward(current: Vec2, target: Vec2, deltaMs: number, reducedMotion: boolean): Vec2 {
  if (reducedMotion) return target;
  const k = 1 - Math.exp(-Math.max(0, deltaMs) / FOLLOW_EASE_MS);
  const next = { x: current.x + (target.x - current.x) * k, y: current.y + (target.y - current.y) * k };
  return isSettled(next, target) ? target : next;
}

/** Whether a ghost is close enough to its spot that easing has nothing left to show. */
export function isSettled(current: Vec2, target: Vec2): boolean {
  return Math.hypot(target.x - current.x, target.y - current.y) < SETTLED_PX;
}

/** How far a ghost has come out of its villager, 0 to 1, easing out. Reduced motion: out at once. */
export function appearProgress(elapsedMs: number, reducedMotion: boolean): number {
  if (reducedMotion) return 1;
  const t = clamp01(elapsedMs / APPEAR_MS);
  return 1 - (1 - t) ** 3;
}

/** A ghost slipping out: from the villager's feet to its spot, growing from small and fading in. */
export function appearPose(from: Vec2, to: Vec2, elapsedMs: number, reducedMotion: boolean): GhostPose {
  const t = appearProgress(elapsedMs, reducedMotion);
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    scale: APPEAR_START_SCALE + (1 - APPEAR_START_SCALE) * t,
    alpha: t,
  };
}

/**
 * A ghost hopping back in: an arc from where it was up and into the villager's body, shrinking
 * and fading. Undefined once it is gone, at once with reduced motion.
 */
export function mergePose(from: Vec2, to: Vec2, elapsedMs: number, reducedMotion: boolean): GhostPose | undefined {
  if (reducedMotion || elapsedMs >= MERGE_MS) return undefined;
  const t = clamp01(elapsedMs / MERGE_MS);
  const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
  return {
    x: from.x + (to.x - from.x) * eased,
    y: from.y + (to.y - from.y) * eased - Math.sin(Math.PI * t) * HOP_HEIGHT,
    scale: 1 - (1 - MERGE_END_SCALE) * eased,
    alpha: 1 - t * t,
  };
}

/**
 * How many whole pixels a floating ghost is raised this moment, 0 to `BOB_PX`. Whole pixels, so it
 * changes only a few times a cycle and an idle ghost needs no fast frames. 0 with reduced motion.
 */
export function bobOffset(nowMs: number, phaseMs: number, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  const angle = (2 * Math.PI * (nowMs + phaseMs)) / BOB_PERIOD_MS;
  return Math.round(((1 - Math.cos(angle)) / 2) * BOB_PX);
}

/** Which running subagents get a ghost (the oldest three), and how many more the last one's "+N" badge counts. */
export function drawnGhosts<T>(running: readonly T[]): { readonly drawn: readonly T[]; readonly extra: number } {
  return { drawn: running.slice(0, MAX_DRAWN_GHOSTS), extra: Math.max(0, running.length - MAX_DRAWN_GHOSTS) };
}

/**
 * A ghost's place in the depth sort, like any standing sprite: by where its feet are, so it is
 * behind its villager when above it on screen and in front when below; level with it, just behind.
 */
export function ghostDepth(ghostFeetY: number, villagerFeetY: number): number {
  const y = Math.round(ghostFeetY);
  const villager = Math.round(villagerFeetY);
  return y === villager ? villager - 0.5 : y;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}
