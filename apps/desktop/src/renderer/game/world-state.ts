import type {
  ActionPlay,
  AnimalState,
  DayPhaseName,
  FeatureKindInfo,
  GameMode,
  ResourceCounts,
  TaskInfo,
  TilePoint,
  VillagerId,
  WeatherName,
  WorldAnimal,
  WorldBridge,
  WorldFeature,
  WorldUpdate,
  WorldView,
  WorldVillager,
} from '@agentverse/protocol';
import { SimTimeEstimator } from './sim-clock.js';
import { VillagerMotion } from './villager-motion.js';

/** One villager as the view tracks it between updates. */
export interface VillagerTrack {
  readonly id: VillagerId;
  name: string;
  cargo: WorldVillager['cargo'];
  readonly motion: VillagerMotion;
  action: ActionPlay | null;
  task: TaskInfo | null;
  busy: boolean;
  held: boolean;
}

/** One animal as the view tracks it: its walk like a villager's, and what it does when it stands. */
export interface AnimalTrack {
  readonly id: string;
  readonly species: string;
  readonly motion: VillagerMotion;
  state: AnimalState;
  /** Simulation time the state began, to time a one-shot pose from. */
  stateSinceMs: number;
  held: boolean;
}

/** What changed in one update, for whoever draws it. */
export interface WorldListener {
  /** The whole world was replaced (first load). */
  reset?(): void;
  /** Ground or water changed on these tiles. */
  tiles?(changed: readonly TilePoint[]): void;
  /** The feature at top-left tile (x, y) changed; `before` is what was there (with its old footprint). */
  feature?(x: number, y: number, before: WorldFeature | undefined, after: WorldFeature | undefined): void;
  /** Villagers were added or removed. */
  population?(): void;
  /** Animals were added or removed. */
  animals?(): void;
  /** The weather or the time of day changed (also after a first load). */
  sky?(): void;
  /** The game mode, the village's wood and stone, or a site's status changed (also after a first load). */
  game?(): void;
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
  /** Every tile of a feature's footprint points at it, so a click on any tile of a hut finds the hut. */
  private readonly featuresByTile = new Map<number, WorldFeature>();
  private readonly featuresById = new Map<string, WorldFeature>();
  private readonly kinds = new Map<string, FeatureKindInfo>();
  private readonly tracks = new Map<VillagerId, VillagerTrack>();
  private readonly animalTracks = new Map<string, AnimalTrack>();
  private readonly listeners = new Set<WorldListener>();
  private seedValue = '';
  private centreValue: TilePoint = { x: 0, y: 0 };
  private phase: DayPhaseName = 'day';
  private weatherValue: WeatherName = 'clear';
  private timeOfDayHeldValue = false;
  private weatherHeldValue = false;
  private modeValue: GameMode = 'creative';
  private resourcesValue: ResourceCounts = { wood: 0, stone: 0 };
  /** Outstanding materials by site id, retained through movement and progress updates. */
  private readonly siteStatuses = new Map<string, string>();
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

  get weather(): WeatherName {
    return this.weatherValue;
  }

  /** The user is holding the weather: it does not change by itself. */
  get timeOfDayHeld(): boolean {
    return this.timeOfDayHeldValue;
  }

  get weatherHeld(): boolean {
    return this.weatherHeldValue;
  }

  get gameMode(): GameMode {
    return this.modeValue;
  }

  /** The village's wood and stone: in storehouses plus in villagers' arms. */
  get resources(): ResourceCounts {
    return this.resourcesValue;
  }

  /** What a site still needs, or null when it has its materials. */
  siteStatus(featureId: string): string | null {
    return this.featuresById.get(featureId)?.site ? (this.siteStatuses.get(featureId) ?? null) : null;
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

  featureById(id: string): WorldFeature | undefined {
    return this.featuresById.get(id);
  }

  /** Every feature once. */
  features(): IterableIterator<WorldFeature> {
    return this.featuresById.values();
  }

  kind(id: string): FeatureKindInfo | undefined {
    return this.kinds.get(id);
  }

  /** Adds kinds that appeared after the world loaded (the user's own); ones already known are left as they are. */
  learnKinds(kinds: readonly FeatureKindInfo[]): void {
    for (const kind of kinds) if (!this.kinds.has(kind.id)) this.kinds.set(kind.id, kind);
  }

  /** How many construction sites are open. */
  siteCount(): number {
    let count = 0;
    for (const feature of this.featuresById.values()) if (feature.site) count++;
    return count;
  }

  /** How many open sites belong to one build (a road is many sites with one placement id). */
  siteCountOf(placementId: string): number {
    let count = 0;
    for (const feature of this.featuresById.values()) if (feature.site?.placementId === placementId) count++;
    return count;
  }

  villager(id: VillagerId): VillagerTrack | undefined {
    return this.tracks.get(id);
  }

  villagers(): IterableIterator<VillagerTrack> {
    return this.tracks.values();
  }

  animal(id: string): AnimalTrack | undefined {
    return this.animalTracks.get(id);
  }

  animals(): IterableIterator<AnimalTrack> {
    return this.animalTracks.values();
  }

  /** Replaces everything with a fresh view from the core. */
  load(view: WorldView): void {
    this.widthValue = view.width;
    this.heightValue = view.height;
    this.ground = [...view.ground];
    this.water = Uint8Array.from(view.water);
    this.featuresByTile.clear();
    this.featuresById.clear();
    for (const feature of view.features) this.addFeature(feature);
    this.weatherValue = view.weather;
    this.weatherHeldValue = view.weatherHeld;
    this.timeOfDayHeldValue = view.timeOfDayHeld ?? false;
    this.modeValue = view.mode;
    this.resourcesValue = view.resources;
    this.siteStatuses.clear();
    for (const feature of view.features) if (feature.site?.status !== undefined) this.siteStatuses.set(feature.id, feature.site.status);
    this.kinds.clear();
    for (const kind of view.featureKinds) {
      this.kinds.set(kind.id, kind);
    }
    this.tracks.clear();
    for (const villager of view.villagers) {
      this.tracks.set(villager.id, this.track(villager));
    }
    this.animalTracks.clear();
    for (const animal of view.animals) this.animalTracks.set(animal.id, this.animalTrack(animal));
    this.seedValue = view.seed;
    this.centreValue = view.centre;
    this.phase = view.dayPhase;
    this.clock.sync(view.timeMs, this.localNow());
    this.listeners.forEach((l) => l.reset?.());
    this.listeners.forEach((l) => l.sky?.());
    this.listeners.forEach((l) => l.game?.());
  }

  /** Applies one batch of changes from the core. */
  apply(update: WorldUpdate): void {
    if (update.replacement) this.load(update.replacement);
    this.clock.sync(update.timeMs, this.localNow());
    const now = this.simNow();
    const tiles: TilePoint[] = [];
    let population = false;
    let animalsChanged = false;
    let sky = false;
    let game = false;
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
          const before = this.featuresByTile.get(this.index(change.x, change.y));
          if (before) this.removeFeature(before);
          const after = change.feature ?? undefined;
          if (before?.site && !after?.site) this.siteStatuses.delete(before.id);
          if (after) this.addFeature(after);
          this.listeners.forEach((l) => l.feature?.(change.x, change.y, before, after));
          break;
        }
        case 'feature-moved': {
          const before = this.featuresById.get(change.feature.id);
          if (before) this.removeFeature(before);
          this.addFeature(change.feature);
          if (before) this.listeners.forEach((l) => l.feature?.(before.x, before.y, before, undefined));
          this.listeners.forEach((l) => l.feature?.(change.feature.x, change.feature.y, undefined, change.feature));
          break;
        }
        case 'site-progress': {
          const before = this.featuresById.get(change.featureId);
          if (!before?.site) break;
          const after: WorldFeature = { ...before, site: { ...before.site, progress: change.progress } };
          this.removeFeature(before);
          this.addFeature(after);
          this.listeners.forEach((l) => l.feature?.(after.x, after.y, before, after));
          break;
        }
        case 'displaced': {
          const track = this.tracks.get(change.villagerId);
          if (track) {
            track.motion.place(change.to.x, change.to.y, 's', null);
            track.action = null;
          }
          break;
        }
        case 'weather':
          this.weatherValue = change.weather;
          sky = true;
          break;
        case 'time-of-day-hold':
          this.timeOfDayHeldValue = change.held;
          sky = true;
          break;
        case 'weather-hold':
          this.weatherHeldValue = change.held;
          sky = true;
          break;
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
        case 'cargo': {
          const track = this.tracks.get(change.villagerId);
          if (track) track.cargo = change.cargo;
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
          sky = true;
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
        case 'animal-added':
          this.animalTracks.set(change.animal.id, this.animalTrack(change.animal));
          animalsChanged = true;
          break;
        case 'animal-removed':
          animalsChanged = this.animalTracks.delete(change.animalId) || animalsChanged;
          break;
        case 'animal-movement': {
          const motion = this.animalTracks.get(change.animalId)?.motion;
          if (change.plan.steps.length === 0) motion?.stop(change.plan.from, change.plan.startMs, now);
          else motion?.setPlan(change.plan, now);
          break;
        }
        case 'animal-state': {
          const track = this.animalTracks.get(change.animalId);
          if (track) {
            track.state = change.state;
            track.stateSinceMs = change.atMs;
            // A walk draws its own direction; standing or grazing faces the way the core says.
            if (change.state !== 'walking') track.motion.face(change.facing);
          }
          break;
        }
        case 'animal-displaced': {
          const track = this.animalTracks.get(change.animalId);
          if (track) track.motion.place(change.to.x, change.to.y, 's', null);
          break;
        }
        case 'animal-held': {
          const track = this.animalTracks.get(change.animalId);
          if (track) {
            track.held = change.held;
            // It stops where it is the moment it is picked up.
            if (change.held) track.motion.place(change.at.x, change.at.y, track.motion.sample(now).facing, null);
          }
          break;
        }
        case 'animal-placed': {
          const track = this.animalTracks.get(change.animalId);
          if (track) track.motion.place(change.at.x, change.at.y, track.motion.sample(now).facing, null);
          break;
        }
        case 'mode':
          this.modeValue = change.mode;
          game = true;
          break;
        case 'resources':
          this.resourcesValue = change.resources;
          game = true;
          break;
        case 'site-status':
          if (change.status === null) this.siteStatuses.delete(change.featureId);
          else this.siteStatuses.set(change.featureId, change.status);
          game = true;
          break;
      }
    }
    if (game) {
      this.listeners.forEach((l) => l.game?.());
    }
    if (tiles.length > 0) {
      this.listeners.forEach((l) => l.tiles?.(tiles));
    }
    if (population) {
      this.listeners.forEach((l) => l.population?.());
    }
    if (animalsChanged) {
      this.listeners.forEach((l) => l.animals?.());
    }
    if (sky) {
      this.listeners.forEach((l) => l.sky?.());
    }
  }

  private animalTrack(animal: WorldAnimal): AnimalTrack {
    return { id: animal.id, species: animal.species, motion: new VillagerMotion(animal.x, animal.y, animal.facing, animal.movement), state: animal.state, stateSinceMs: animal.sinceMs, held: animal.held };
  }

  private addFeature(feature: WorldFeature): void {
    this.featuresById.set(feature.id, feature);
    for (let dy = 0; dy < (feature.h ?? 1); dy++) {
      for (let dx = 0; dx < (feature.w ?? 1); dx++) {
        if (this.inBounds(feature.x + dx, feature.y + dy)) this.featuresByTile.set(this.index(feature.x + dx, feature.y + dy), feature);
      }
    }
  }

  private removeFeature(feature: WorldFeature): void {
    this.featuresById.delete(feature.id);
    for (let dy = 0; dy < (feature.h ?? 1); dy++) {
      for (let dx = 0; dx < (feature.w ?? 1); dx++) {
        const key = this.index(feature.x + dx, feature.y + dy);
        if (this.featuresByTile.get(key)?.id === feature.id) this.featuresByTile.delete(key);
      }
    }
  }

  private track(villager: WorldVillager): VillagerTrack {
    return {
      id: villager.id,
      name: villager.name,
      cargo: villager.cargo,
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
