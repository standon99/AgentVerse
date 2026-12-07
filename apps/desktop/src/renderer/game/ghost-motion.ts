import type { Vec2 } from './world-geometry.js';

export const GHOST_ALPHA = 0.92;
/** The last drawn ghost carries a "+N" badge for the rest. */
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

/** Where a ghost is drawn this frame: its feet, and its size and opacity as shares of the full ghost's. */
export interface GhostPose {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly alpha: number;
}

function hash(seed: number, step: number): number {
  let value = seed + Math.imul(step, 0x9e3779b9);
  value = Math.imul(value ^ (value >>> 16), 0x21f0aaad);
  value = Math.imul(value ^ (value >>> 15), 0x735a2d97);
  return (value ^ (value >>> 15)) >>> 0;
}

/**
 * A ghost roams one side of its villager for three drifts, then crosses to the other, so it is
 * seen moving about rather than forever passing across the villager's body.
 */
export function wanderPoint(seed: number, step: number): Vec2 {
  const stay = Math.floor((step + (hash(seed, 5) % 3)) / 3);
  const side = (hash(seed, 0) + stay) % 2 === 0 ? 1 : -1;
  return { x: side * (14 + hash(seed, step * 4 + 1) % 21), y: -40 + hash(seed, step * 4 + 2) % 45 };
}

/** Time to drift from point step to step + 1, then linger there. */
export function wanderSchedule(seed: number, step: number): { driftMs: number; lingerMs: number } {
  return { driftMs: 1400 + hash(seed, step * 4 + 3) % 1201, lingerMs: 300 + hash(seed, step * 4 + 4) % 901 };
}

export interface WanderOffset extends Vec2 {
  readonly direction: 'left' | 'right';
}

export function wanderOffset(seed: number, elapsedMs: number, reducedMotion = false): WanderOffset {
  let step = 0;
  let remaining = Math.max(0, elapsedMs);
  let schedule = wanderSchedule(seed, step);
  while (!reducedMotion && remaining > schedule.driftMs + schedule.lingerMs) {
    remaining -= schedule.driftMs + schedule.lingerMs;
    schedule = wanderSchedule(seed, ++step);
  }
  const from = wanderPoint(seed, step);
  const to = wanderPoint(seed, step + 1);
  const direction = to.x < from.x ? 'left' : 'right';
  if (reducedMotion || remaining === 0) return { ...from, direction };
  if (remaining >= schedule.driftMs) return { ...to, direction };
  const t = remaining / schedule.driftMs;
  const eased = t * t * (3 - 2 * t);
  return { x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased, direction };
}

/** How far a ghost has come out of its villager, 0 to 1, easing out. Reduced motion: out at once. */
export function appearProgress(elapsedMs: number, reducedMotion: boolean): number {
  if (reducedMotion) return 1;
  const t = clamp01(elapsedMs / APPEAR_MS);
  return 1 - (1 - t) ** 3;
}

/** A ghost slipping out: from the villager's chest to its spot, growing from small and fading in. */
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
 * A ghost's place in the depth sort: always just in front of its villager. It is a third of the
 * villager's size, so behind the body it would simply vanish, and it floats, so it has no ground
 * position of its own to sort by.
 */
export function ghostDepth(villagerFeetY: number): number {
  return Math.round(villagerFeetY) + 0.5;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}
