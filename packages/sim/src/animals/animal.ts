import type { Direction, Point } from '../core/geometry.js';
import type { Movement } from '../villagers/villager.js';

/** What an animal is doing: standing, on the move, or a pause to graze (which has its own animation). */
export type AnimalMode = 'idle' | 'walking' | 'grazing';

/** The animation tag a renderer plays for each mode. */
export const ANIMAL_ANIMATIONS: Readonly<Record<AnimalMode, string>> = { idle: 'idle', walking: 'walk', grazing: 'graze' };

/** Plain data for snapshots. */
export interface AnimalState {
  readonly id: string;
  readonly species: string;
  readonly home: Point;
  readonly x: number;
  readonly y: number;
  readonly facing: Direction;
  readonly state: AnimalMode;
  readonly movement: Movement | null;
  /** When an idle animal next decides what to do, or when a grazing one is done. */
  readonly nextAtMs: number;
}

/** Read-only view handed to renderers and the app. */
export interface AnimalView {
  readonly id: string;
  readonly species: string;
  readonly home: Point;
  readonly x: number;
  readonly y: number;
  /** Tile being walked towards and how far along (0 to 1); null when standing. */
  readonly next: { readonly x: number; readonly y: number; readonly progress: number } | null;
  readonly facing: Direction;
  readonly state: AnimalMode;
  readonly animation: string;
  /** Picked up by the user. */
  readonly held: boolean;
}

/**
 * An animal in the world. Holds state only; `AnimalSystem` moves and decides for it. It is a
 * different kind of thing from a villager on purpose: it has no tasks, needs or inventory, and
 * nothing about it blocks or is blocked by villagers.
 */
export class Animal {
  readonly id: string;
  readonly species: string;
  home: Point;
  x: number;
  y: number;
  facing: Direction;
  state: AnimalMode;
  movement: Movement | null;
  nextAtMs: number;
  /** Held by the user's hand. Transient, like a held villager: not saved. */
  held = false;

  constructor(s: AnimalState) {
    this.id = s.id;
    this.species = s.species;
    this.home = { ...s.home };
    this.x = s.x;
    this.y = s.y;
    this.facing = s.facing;
    this.state = s.state;
    this.movement = s.movement === null ? null : { ...s.movement, path: [...s.movement.path], stepDurations: [...s.movement.stepDurations] };
    this.nextAtMs = s.nextAtMs;
  }

  get position(): Point {
    return { x: this.x, y: this.y };
  }

  view(nowMs: number): AnimalView {
    let next: AnimalView['next'] = null;
    const m = this.movement;
    if (m !== null) {
      const target = m.path[m.index];
      const duration = m.stepDurations[m.index] ?? 1;
      if (target !== undefined) next = { x: target.x, y: target.y, progress: Math.max(0, Math.min(1, (nowMs - m.stepStartMs) / duration)) };
    }
    return { id: this.id, species: this.species, home: { ...this.home }, x: this.x, y: this.y, next, facing: this.facing, state: this.state, animation: ANIMAL_ANIMATIONS[this.state], held: this.held };
  }

  toState(): AnimalState {
    return {
      id: this.id,
      species: this.species,
      home: { ...this.home },
      x: this.x,
      y: this.y,
      facing: this.facing,
      state: this.state,
      movement: this.movement === null ? null : { ...this.movement, path: [...this.movement.path], stepDurations: [...this.movement.stepDurations] },
      nextAtMs: this.nextAtMs,
    };
  }
}
