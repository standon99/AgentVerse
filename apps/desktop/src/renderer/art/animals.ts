import type { AnimalDefinition, SheetDirection } from './manifest.js';

/**
 * Which picture to draw for an animal, without touching any pixels. Ported from
 * tools/asset-pipeline/runtime/animals.mjs (the tests compare the two), so the scene only has to
 * put the rectangles it is given on screen.
 */

/** The source rectangle of one animal frame, in a variant's sheet. */
export interface AnimalFrame {
  readonly file: string;
  readonly sx: number;
  readonly sy: number;
  readonly w: number;
  readonly h: number;
  readonly frame: number;
}

/**
 * The frame to draw `ms` after an animation started. A looping animation wraps; a one-shot
 * animation holds its last frame.
 */
export function animalFrame(animal: AnimalDefinition, animation: string, direction: SheetDirection, ms: number, variant?: string): AnimalFrame {
  const anim = animal.animations[animation];
  if (!anim) throw new Error(`no animation ${animation}`);
  const row = animal.directions.indexOf(direction);
  if (row < 0) throw new Error(`unknown direction ${direction}`);
  const chosen = animal.variants[variant ?? animal.defaultVariant];
  if (!chosen) throw new Error(`no variant ${variant}`);
  const n = anim.columns.length;
  const step = Math.floor(Math.max(0, ms) / anim.frameMs);
  const frame = anim.loop ? step % n : Math.min(n - 1, step);
  const [w, h] = animal.frameSize;
  return { file: chosen.file, sx: (anim.columns[frame] as number) * w, sy: row * h, w, h, frame };
}

/** Where to draw an animal standing at world pixel (x, y), its ground point, and the depth it sorts at. */
export function animalPlacement(animal: AnimalDefinition, x: number, y: number): { left: number; top: number; sortKey: number } {
  const [ax, ay] = animal.anchor;
  return { left: Math.round(x - ax), top: Math.round(y - ay), sortKey: y };
}

/** The shadow frame for a direction: same size and anchor as the animal, drawn at the same left and top. */
export function animalShadow(animal: AnimalDefinition, direction: SheetDirection): { file: string; sx: number; sy: number; w: number; h: number } {
  const row = animal.shadow.rows.indexOf(direction);
  const [w, h] = animal.shadow.frameSize;
  return { file: animal.shadow.file, sx: 0, sy: row * h, w, h };
}

/** A colour variant chosen from an animal's id, so it keeps its colour across frames and launches. */
export function pickVariant(animal: AnimalDefinition, id: string, allowed?: readonly string[]): string {
  const names = allowed && allowed.length > 0 ? allowed : Object.keys(animal.variants);
  let h = 2166136261;
  for (const ch of String(id)) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return names[h % names.length] as string;
}

/** The direction an animal faces when moving by (dx, dy) pixels; `previous` when not moving. Horizontal wins ties. */
export function facing(dx: number, dy: number, previous: SheetDirection = 's'): SheetDirection {
  if (!dx && !dy) return previous;
  if (Math.abs(dx) >= Math.abs(dy)) return dx < 0 ? 'w' : 'e';
  return dy < 0 ? 'n' : 's';
}

/** An animated sprite strip, such as the fountain's. */
export interface StripEntry {
  readonly frames?: number;
  readonly frameSize: readonly [number, number];
  readonly frameMs?: number;
}

/** The frame of an animated strip `ms` after it started. */
export function stripFrame(entry: StripEntry, ms: number): { sx: number; sy: number; w: number; h: number; frame: number } {
  const n = entry.frames || 1;
  const frame = Math.floor(Math.max(0, ms) / (entry.frameMs || 1000)) % n;
  return { sx: frame * entry.frameSize[0], sy: 0, w: entry.frameSize[0], h: entry.frameSize[1], frame };
}

/** How long each picture of a pecking chicken shows, alternating its graze and idle frames. */
export const PECK_MS = 220;

/**
 * What an animal looks like at one moment: the animation to play and the time into it. Only the
 * view's own rules live here, on top of the reference's frame maths.
 * - Walking plays `walk`; a duck on water paddles (`swim`) whether it moves or not and dabbles
 *   (`dabble`) for a graze.
 * - Standing plays `idle`; grazing plays `graze`, and a pecking animal alternates graze and the
 *   first idle frame, as the manifest says to.
 * Idle and walk run from `phaseMs`, an offset per animal, so a flock does not move in step.
 */
export interface AnimalPose {
  animation: string;
  /** Milliseconds into the animation. */
  ms: number;
  /** True when this pose has no shadow under it (a duck on water: its sheet already has the wake). */
  shadowless: boolean;
  /** Draw the first frame of `idle` (time 0) instead: the other half of a chicken's peck. */
  idleFrame: boolean;
}

export function animalPose(animal: AnimalDefinition, state: { readonly moving: boolean; readonly grazing: boolean; readonly onWater: boolean; readonly nowMs: number; readonly stateSinceMs: number; readonly phaseMs: number }): AnimalPose {
  const swims = animal.animations['swim'] !== undefined && state.onWater;
  if (state.grazing && !state.moving) {
    if (swims && animal.animations['dabble']) return { animation: 'dabble', ms: state.nowMs - state.stateSinceMs, shadowless: true, idleFrame: false };
    const peck = /alternately/.test(animal.grazeShows);
    if (peck && Math.floor(Math.max(0, state.nowMs - state.stateSinceMs) / PECK_MS) % 2 === 1) return { animation: 'idle', ms: 0, shadowless: false, idleFrame: true };
    return { animation: 'graze', ms: state.nowMs - state.stateSinceMs, shadowless: false, idleFrame: false };
  }
  if (swims) return { animation: 'swim', ms: state.nowMs + state.phaseMs, shadowless: true, idleFrame: false };
  return { animation: state.moving ? 'walk' : 'idle', ms: state.nowMs + state.phaseMs, shadowless: false, idleFrame: false };
}
