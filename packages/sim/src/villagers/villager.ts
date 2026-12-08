import { copyFeature, type Feature } from '../world/tile-grid.js';
import type { Direction, Point } from '../core/geometry.js';
import type { IntentSource } from '../events.js';

export type NeedId = 'energy' | 'social' | 'curiosity';
export const NEED_IDS: readonly NeedId[] = ['energy', 'social', 'curiosity'];

/** 0 to 100. Energy and social are satisfied when high; curiosity is an itch that grows. */
export type Needs = Record<NeedId, number>;

/** How needs drift per simulated second while awake and not doing anything about them. */
export const NEED_DRIFT_PER_SECOND: Readonly<Needs> = { energy: -0.05, social: -0.06, curiosity: 0.08 };

/** What an intent's target resolved to, in a form that survives a snapshot. */
export interface TaskTarget {
  readonly seat?: number;
  readonly temporaryFire?: true;
  readonly kind: 'none' | 'tile' | 'feature' | 'landmark' | 'villager';
  /** The tile acted on, or null for actions done on the spot. */
  readonly focus: Point | null;
  readonly featureId: string | null;
  readonly landmarkId: string | null;
  readonly villagerId: string | null;
  /** Set when the target is an animal (tending it). */
  readonly animalId?: string | null;
}

/** A stop on the way to the target: the storehouse a builder fetches materials from first. */
export interface TaskVia {
  readonly featureId: string;
}

export interface Task {
  readonly intentId: string;
  readonly actionId: string;
  readonly source: IntentSource;
  target: TaskTarget;
  phase: 'walking' | 'performing';
  /** Tiles the villager may stand on to perform; empty means "where it already is". */
  goals: Point[];
  performEndsAtMs: number | null;
  performStartedAtMs?: number;
  /** The other half of a two-villager action (chat partner); its task ends with this one. */
  linkedVillagerId: string | null;
  replans: number;
  /** Set while the villager is still on its way to a storehouse to fetch what the target site lacks. */
  via?: TaskVia;
  /** Parked cart reserved until the villager reaches it. */
  cartPickup?: string;
  /** The tile it performs from, once chosen, for actions only one villager may do from a given tile. */
  stand?: Point;
}

/** A path being walked. Step timings are fixed when planned, so the plan sent to the renderer is exact. */
export interface Movement {
  readonly path: Point[];
  /** Index in `path` of the tile being walked towards. */
  index: number;
  stepStartMs: number;
  readonly stepDurations: number[];
  /** `TileGrid.version` when planned; the path is re-checked once the map moves on. */
  planVersion: number;
}

export interface BusyLock {
  readonly reason: string;
}

/** What a held villager reports as its lock, so everyone sees it as unavailable. */
export const HELD_LOCK: BusyLock = { reason: 'being carried by the user' };

/** Plain data for snapshots. */
export interface VillagerState {
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly facing: Direction;
  /** A cart off the map, with its load and last trailing tile. */
  readonly cart?: Readonly<Feature>;
  readonly inventory: Readonly<Record<string, number>>;
  readonly needs: Readonly<Needs>;
  readonly task: Task | null;
  readonly movement: Movement | null;
  readonly busy: BusyLock | null;
}

/** Read-only view handed to renderers and the app. */
export interface VillagerView {
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  /** Tile being walked towards and how far along (0 to 1); null when standing. */
  readonly next: { readonly x: number; readonly y: number; readonly progress: number } | null;
  readonly facing: Direction;
  /** A cart off the map, with its load and last trailing tile. */
  readonly cart?: Readonly<Feature>;
  readonly inventory: Readonly<Record<string, number>>;
  readonly needs: Readonly<Needs>;
  readonly activity: string;
  readonly task: { readonly actionId: string; readonly source: IntentSource; readonly phase: Task['phase'] } | null;
  readonly busy: BusyLock | null;
}

/**
 * A villager in the world. Holds state only; `TaskRunner` moves it and `IntentValidator` decides
 * what it may be asked to do.
 */
export class Villager {
  readonly id: string;
  name: string;
  x: number;
  y: number;
  facing: Direction;
  cart: Feature | undefined;
  inventory: Record<string, number>;
  needs: Needs;
  task: Task | null;
  movement: Movement | null;
  /** Set while the villager does real agent work for the user. Only the user may give it tasks then. */
  busy: BusyLock | null;
  /**
   * Picked up by the user and not yet put down. Transient on purpose: it is not part of the
   * saved state, so a restored world has nobody held.
   */
  held = false;

  constructor(state: VillagerState) {
    this.id = state.id;
    this.name = state.name;
    this.x = state.x;
    this.y = state.y;
    this.facing = state.facing;
    this.cart = state.cart === undefined ? undefined : copyFeature(state.cart);
    this.inventory = { ...state.inventory };
    this.needs = { ...state.needs };
    this.task = state.task === null ? null : structuredCloneTask(state.task);
    this.movement = state.movement === null ? null : { ...state.movement, path: [...state.movement.path], stepDurations: [...state.movement.stepDurations] };
    this.busy = state.busy;
  }

  static create(id: string, name: string, at: Point): Villager {
    return new Villager({
      id,
      name,
      x: at.x,
      y: at.y,
      facing: 's',
      inventory: {},
      needs: { energy: 80, social: 60, curiosity: 30 },
      task: null,
      movement: null,
      busy: null,
    });
  }

  get position(): Point {
    return { x: this.x, y: this.y };
  }

  /** Why nobody but the user may assign it, if anything: being held, or real agent work. */
  get lock(): BusyLock | null {
    return this.held ? HELD_LOCK : this.busy;
  }

  get isIdle(): boolean {
    return this.task === null;
  }

  count(item: string): number {
    return this.inventory[item] ?? 0;
  }

  /** Adds (or with a negative amount removes) items, keeping counts within [0, limit]. Returns the change made. */
  adjust(item: string, amount: number, limit: number): number {
    const before = this.count(item);
    const after = Math.max(0, Math.min(amount < 0 ? Infinity : Math.max(before, limit), before + amount));
    if (after === 0) delete this.inventory[item];
    else this.inventory[item] = after;
    return after - before;
  }

  changeNeed(need: NeedId, delta: number): void {
    this.needs[need] = Math.max(0, Math.min(100, this.needs[need] + delta));
  }

  /** Where the villager is drawn: between tiles while walking. */
  view(nowMs: number, activity: string): VillagerView {
    let next: VillagerView['next'] = null;
    const m = this.movement;
    if (m !== null) {
      const target = m.path[m.index];
      const duration = m.stepDurations[m.index] ?? 1;
      if (target !== undefined) next = { x: target.x, y: target.y, progress: Math.max(0, Math.min(1, (nowMs - m.stepStartMs) / duration)) };
    }
    return {
      id: this.id,
      name: this.name,
      x: this.x,
      y: this.y,
      next,
      facing: this.facing,
      inventory: { ...this.inventory },
      ...(this.cart === undefined ? {} : { cart: copyFeature(this.cart) }),
      needs: { ...this.needs },
      activity,
      task: this.task === null ? null : { actionId: this.task.actionId, source: this.task.source, phase: this.task.phase },
      busy: this.lock,
    };
  }

  toState(): VillagerState {
    return {
      id: this.id,
      name: this.name,
      x: this.x,
      y: this.y,
      facing: this.facing,
      inventory: { ...this.inventory },
      ...(this.cart === undefined ? {} : { cart: copyFeature(this.cart) }),
      needs: { ...this.needs },
      task: this.task === null ? null : structuredCloneTask(this.task),
      movement: this.movement === null ? null : { ...this.movement, path: [...this.movement.path], stepDurations: [...this.movement.stepDurations] },
      busy: this.busy,
    };
  }
}

function structuredCloneTask(task: Task): Task {
  return { ...task, target: { ...task.target }, goals: [...task.goals], ...(task.via !== undefined ? { via: { ...task.via } } : {}), ...(task.stand !== undefined ? { stand: { ...task.stand } } : {}) };
}
