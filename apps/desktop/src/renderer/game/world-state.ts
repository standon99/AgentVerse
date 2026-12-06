import type {
  ActionPlay,
  DayPhaseName,
  FeatureKindInfo,
  TaskInfo,
  TilePoint,
  VillagerId,
  WorldBridge,
  WorldFeature,
  WorldUpdate,
  WorldView,
  WorldVillager,
} from '@agent-village/protocol';
import { SimTimeEstimator } from './sim-clock.js';
import { VillagerMotion } from './villager-motion.js';

/** One villager as the view tracks it between updates. */
export interface VillagerTrack {
  readonly id: VillagerId;
  name: string;
  readonly motion: VillagerMotion;
  action: ActionPlay | null;
  task: TaskInfo | null;
  busy: boolean;
  held: boolean;
}

/** What changed in one update, for whoever draws it. */
export interface WorldListener {
  /** The whole world was replaced (first load). */
  reset?(): void;
  /** Ground or water changed on these tiles. */
  tiles?(changed: readonly TilePoint[]): void;
  /** The feature on a tile changed; `before` is what was there. */
  feature?(x: number, y: number, before: WorldFeature | undefined, after: WorldFeature | undefined): void;
  /** Villagers were added or removed. */
  population?(): void;
}

/**
 * The view's copy of the world: ground, water and features per tile, and every villager's walk
 * and action, kept in step from the core's updates. Holds data only; the scene draws it and the
 * app reads it. Updates keep arriving while rendering is stopped, so the view always resumes on
 * the current world.
 */
export class WorldState {
  readonly clock = new SimTimeEstimator();
  private widthValue = 0;
  private heightValue = 0;
  private ground: string[] = [];
  private water = new Uint8Array(0);
  private readonly featuresByTile = new Map<number, WorldFeature>();
  private readonly kinds = new Map<string, FeatureKindInfo>();
  private readonly tracks = new Map<VillagerId, VillagerTrack>();
  private readonly listeners = new Set<WorldListener>();
  private seedValue = '';
  private centreValue: TilePoint = { x: 0, y: 0 };
  private phase: DayPhaseName = 'day';
  private unsubscribe: (() => void) | undefined;

  /** @param localNow the local monotonic clock, in milliseconds. */
  constructor(private readonly localNow: () => number) {}

  /** Loads the world and follows its updates. Updates that arrive during loading are applied after it. */
  async connect(bridge: WorldBridge): Promise<void> {
    const early: WorldUpdate[] = [];
    let loaded = false;
    this.unsubscribe = bridge.onWorldUpdate((update) => (loaded ? this.apply(update) : early.push(update)));
    const view = await bridge.getWorld();
    this.load(view);
    loaded = true;
    // Older updates are already part of the view. Ones from the same moment may or may not be;
    // applying a change twice leaves the same state, so they are applied.
    for (const update of early) {
      if (update.timeMs >= view.timeMs) this.apply(update);
    }
  }

  disconnect(): void {
    this.unsubscribe?.();
  }

  subscribe(listener: WorldListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get width(): number {
    return this.widthValue;
  }

  get height(): number {
    return this.heightValue;
  }

  get seed(): string {
    return this.seedValue;
  }

  get centre(): TilePoint {
    return this.centreValue;
  }

  get dayPhase(): DayPhaseName {
    return this.phase;
  }

  /** Simulation time now, by the local clock. */
  simNow(): number {
    return this.clock.now(this.localNow());
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.widthValue && y < this.heightValue;
  }

  groundAt(x: number, y: number): string {
    return this.ground[this.index(x, y)] ?? 'grass';
  }

  waterAt(x: number, y: number): number {
    return this.inBounds(x, y) ? (this.water[this.index(x, y)] ?? 0) : 0;
  }

  featureAt(x: number, y: number): WorldFeature | undefined {
    return this.featuresByTile.get(this.index(x, y));
  }

  features(): IterableIterator<WorldFeature> {
    return this.featuresByTile.values();
  }

  kind(id: string): FeatureKindInfo | undefined {
    return this.kinds.get(id);
  }

  villager(id: VillagerId): VillagerTrack | undefined {
    return this.tracks.get(id);
  }

  villagers(): IterableIterator<VillagerTrack> {
    return this.tracks.values();
  }

  /** Replaces everything with a fresh view from the core. */
  load(view: WorldView): void {
    this.widthValue = view.width;
    this.heightValue = view.height;
    this.ground = [...view.ground];
    this.water = Uint8Array.from(view.water);
    this.featuresByTile.clear();
    for (const feature of view.features) {
      this.featuresByTile.set(this.index(feature.x, feature.y), feature);
    }
    this.kinds.clear();
    for (const kind of view.featureKinds) {
      this.kinds.set(kind.id, kind);
    }
    this.tracks.clear();
    for (const villager of view.villagers) {
      this.tracks.set(villager.id, this.track(villager));
    }
    this.seedValue = view.seed;
    this.centreValue = view.centre;
    this.phase = view.dayPhase;
    this.clock.sync(view.timeMs, this.localNow());
    this.listeners.forEach((l) => l.reset?.());
  }

  /** Applies one batch of changes from the core. */
  apply(update: WorldUpdate): void {
    this.clock.sync(update.timeMs, this.localNow());
    const now = this.simNow();
    const tiles: TilePoint[] = [];
    let population = false;
    for (const change of update.changes) {
      switch (change.type) {
        case 'ground':
          if (this.inBounds(change.x, change.y)) {
            this.ground[this.index(change.x, change.y)] = change.ground;
            tiles.push({ x: change.x, y: change.y });
          }
          break;
        case 'water':
          for (const tile of change.tiles) {
            if (this.inBounds(tile.x, tile.y)) {
              this.water[this.index(tile.x, tile.y)] = tile.depth;
              tiles.push({ x: tile.x, y: tile.y });
            }
          }
          break;
        case 'feature': {
          if (!this.inBounds(change.x, change.y)) break;
          const key = this.index(change.x, change.y);
          const before = this.featuresByTile.get(key);
          if (change.feature) this.featuresByTile.set(key, change.feature);
          else this.featuresByTile.delete(key);
          const after = change.feature ?? undefined;
          this.listeners.forEach((l) => l.feature?.(change.x, change.y, before, after));
          break;
        }
        case 'movement':
          this.tracks.get(change.villagerId)?.motion.setPlan(change.plan, now);
          break;
        case 'stopped':
          this.tracks.get(change.villagerId)?.motion.stop(change.at, change.atMs, now);
          break;
        case 'action-started': {
          const track = this.tracks.get(change.villagerId);
          if (track) {
            track.action = change.action;
            track.motion.face(change.action.facing);
          }
          break;
        }
        case 'action-ended': {
          const track = this.tracks.get(change.villagerId);
          if (track && track.action?.actionId === change.actionId) track.action = null;
          break;
        }
        case 'task': {
          const track = this.tracks.get(change.villagerId);
          if (track) track.task = change.task;
          break;
        }
        case 'busy': {
          const track = this.tracks.get(change.villagerId);
          if (track) track.busy = change.busy;
          break;
        }
        case 'villager-added':
          this.tracks.set(change.villager.id, this.track(change.villager));
          population = true;
          break;
        case 'villager-removed':
          population = this.tracks.delete(change.villagerId) || population;
          break;
        case 'day-phase':
          this.phase = change.phase;
          break;
        case 'held': {
          const track = this.tracks.get(change.villagerId);
          if (track) track.held = change.held;
          break;
        }
        case 'placed': {
          const track = this.tracks.get(change.villagerId);
          if (track) {
            track.motion.place(change.at.x, change.at.y, 's', null);
            track.action = null;
          }
          break;
        }
        case 'renamed': {
          const track = this.tracks.get(change.villagerId);
          if (track) track.name = change.name;
          break;
        }
      }
    }
    if (tiles.length > 0) {
      this.listeners.forEach((l) => l.tiles?.(tiles));
    }
    if (population) {
      this.listeners.forEach((l) => l.population?.());
    }
  }

  private track(villager: WorldVillager): VillagerTrack {
    return {
      id: villager.id,
      name: villager.name,
      motion: new VillagerMotion(villager.x, villager.y, villager.facing, villager.movement),
      action: villager.action,
      task: villager.task,
      busy: villager.busy,
      held: villager.held,
    };
  }

  private index(x: number, y: number): number {
    return y * this.widthValue + x;
  }
}
