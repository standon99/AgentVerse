import type {
  AnimalDropReply,
  DropReply,
  EditReply,
  GameMode,
  PickUpReply,
  ResourceCounts,
  VillagerId,
  TimeOfDayChoice,
  WeatherChoice,
  WorldChange,
  WorldIntentReply,
  WorldIntentRequest,
  WorldTarget,
  WorldAnimal,
  WorldUpdate,
  WorldView,
  WorldVillager,
} from '@agentverse/protocol';
import { World, type IntentTarget, type Point, type SimEvent, type VillagerView as SimVillager } from '@agentverse/sim';
import type { DocumentStore, Scheduler } from '../ports.js';
import { animalOf, buildWorldView, statusChanges, translateEvent, worldVillagers, villagerCargo, worldResourceCounts } from './world-translation.js';

export interface WorldServiceOptions {
  /** Simulation tick while the village is on screen. */
  readonly visibleTickMs: number;
  /** Much slower while hidden: the world still lives, it just catches up in bigger steps. */
  readonly hiddenTickMs: number;
  /** How often the world is written to disk, besides at quit. */
  readonly saveEveryMs: number;
  /** An update is sent at least this often, even with no changes, so the view's clock stays in step. */
  readonly heartbeatMs: number;
  /** A single tick never advances further than this, so waking from sleep does not replay hours. */
  readonly maxStepMs: number;
  /** Townsfolk in a new world. */
  readonly population: number;
}

export const DEFAULT_WORLD_OPTIONS: WorldServiceOptions = {
  visibleTickMs: 125,
  hiddenTickMs: 1000,
  saveEveryMs: 30_000,
  heartbeatMs: 1000,
  maxStepMs: 5000,
  population: 8,
};

export interface WorldServiceDeps {
  readonly store: DocumentStore;
  readonly scheduler: Scheduler;
  /** Wall-clock milliseconds; the simulation advances by real elapsed time. */
  readonly now: () => number;
  /** A seed for a brand-new world. */
  readonly newSeed: () => number | string;
  readonly reportError: (message: string, error: unknown) => void;
  /** Shapes a brand-new world before it is used (the browser preview's ready-built town); may return a replacement. */
  readonly prepare?: (world: World) => World;
  readonly log: (message: string) => void;
  readonly options?: Partial<WorldServiceOptions>;
  /** Tells the owner where a failed save was preserved. */
  readonly recoveryNotice?: (message: string) => void;
}

/** Someone who lives in the world, as the rest of the core needs to know them. */
export interface Inhabitant {
  readonly id: VillagerId;
  readonly name: string;
}

/** How far from a refused drop tile a free tile is looked for. */
const DROP_SEARCH_TILES = 3;

/** How many of the nearest free villagers are tried for an intent with no villager named. */
const CANDIDATES_TRIED = 4;

/**
 * Owns the simulation in the core: creates or restores the world, steps it on a slow fixed tick
 * (slower still while hidden), saves it regularly and at quit, turns simulation events into
 * batched view updates, and accepts the user's world commands. It keeps running whether or not
 * anything is drawing it.
 */
export class WorldService {
  private worldValue: World | undefined;
  private unsubscribeWorld: (() => void) | undefined;
  private currentMapIdValue: string | undefined;
  private centre: Point = { x: 0, y: 0 };
  private readonly options: WorldServiceOptions;
  private readonly listeners = new Set<(update: WorldUpdate) => void>();
  private readonly simListeners = new Set<(event: SimEvent) => void>();
  private pending: WorldChange[] = [];
  private cancelTick: (() => void) | undefined;
  private lastTickAt = 0;
  private lastSentAt = Number.NEGATIVE_INFINITY;
  private lastSavedAt = 0;
  private visible = true;
  private running = false;
  private saveQueue: Promise<void> = Promise.resolve();
  private savedOnce = false;
  private readonly lastCargo = new Map<string, string>();
  private lastResources: ResourceCounts | undefined;
  private lastStatuses: ReadonlyMap<string, string> = new Map();
  private readonly pickedFrom = new Map<VillagerId, Point>();
  private readonly animalPickedFrom = new Map<string, Point>();

  constructor(private readonly deps: WorldServiceDeps) {
    this.options = { ...DEFAULT_WORLD_OPTIONS, ...deps.options };
  }

  /** The live world. Only valid after `start`. */
  get world(): World {
    if (!this.worldValue) {
      throw new Error('The world has not been started');
    }
    return this.worldValue;
  }

  /** Restores the saved world, or generates a new one when there is none or it cannot be read. */
  async start(): Promise<void> {
    const restored = await this.restore();
    const world = restored ?? this.generate();
    this.worldValue = world;
    this.lastResources = worldResourceCounts(world);
    this.lastStatuses = world.siteStatuses();
    this.centre = world.snapshot().start;
    this.unsubscribeWorld = world.on((event) => this.handleSimEvent(event));
    this.running = true;
    this.lastTickAt = this.deps.now();
    this.lastSavedAt = this.lastTickAt;
    if (!restored) {
      // A new world is written at once, so a crash in the first minute does not lose it.
      void this.save();
    }
    this.armTick(0);
  }

  /** Stops ticking and writes the world one last time. */
  async stop(): Promise<void> {
    this.running = false;
    this.cancelTick?.();
    this.cancelTick = undefined;
    if (this.worldValue) {
      void this.save();
    }
    await this.saveQueue;
  }

  /** Writes the world at once, for a host that may end the app without warning. False when it could not be saved. */
  saveNow(): Promise<boolean> {
    this.lastSavedAt = this.deps.now();
    return this.save();
  }

  inhabitants(): Inhabitant[] {
    return this.world.villagers().map((v) => ({ id: v.id, name: v.name }));
  }

  /** Gives a villager who exists only as a saved profile (from before the world existed) a place in it. */
  adopt(inhabitant: Inhabitant): void {
    if (!this.world.villager(inhabitant.id)) {
      this.world.addVillager(inhabitant.id, inhabitant.name);
    }
  }

  /** Someone new moves in with the next unused name, near the village's starting point; the simulation checks it. */
  addInhabitant(id: VillagerId): { readonly ok: true; readonly inhabitant: Inhabitant } | { readonly ok: false; readonly reason: string } {
    const result = this.world.addInhabitant({ id });
    this.flushSoon();
    return result.ok ? { ok: true, inhabitant: { id: result.villager.id, name: result.villager.name } } : { ok: false, reason: capitalise(result.reason) };
  }

  /** The villager leaves the world; whatever it was doing there is cancelled. False when there was no such villager. */
  removeInhabitant(id: VillagerId): boolean {
    const removed = this.world.removeVillager(id);
    this.pickedFrom.delete(id);
    this.flushSoon();
    return removed;
  }

  view(): WorldView {
    return buildWorldView(this.world, this.centre);
  }

  onUpdate(listener: (update: WorldUpdate) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Raw simulation events, for other parts of the core. Returns an unsubscribe function. */
  onSimEvent(listener: (event: SimEvent) => void): () => void {
    this.simListeners.add(listener);
    return () => this.simListeners.delete(listener);
  }

  /**
   * Submits an intent with the user's authority. With no villager named, tries the nearest free
   * villagers in turn (someone may lack the wood a dam needs) and reports the nearest one's reason
   * if none can do it.
   */
  submit(request: WorldIntentRequest): WorldIntentReply {
    const world = this.world;
    const target = toIntentTarget(request.target);
    const candidates = request.villagerId ? [request.villagerId] : this.freeVillagersNear(this.targetPoint(request.target));
    if (candidates.length === 0) {
      return { accepted: false, reason: 'Everyone is busy right now. Try again in a moment.' };
    }
    let firstRefusal: string | undefined;
    for (const villagerId of candidates) {
      const result = world.submitIntent({ villagerId, actionId: request.actionId, target, source: 'user' });
      if (result.accepted) {
        this.flushSoon();
        return { accepted: true, villagerId, summary: result.summary };
      }
      firstRefusal ??= capitalise(result.reason);
    }
    return { accepted: false, reason: firstRefusal ?? 'Nobody can do that right now.' };
  }

  /** Picks a villager up with the user's hand, remembering where from so a cancelled drop can return it. */
  pickUp(villagerId: VillagerId): PickUpReply {
    const villager = this.world.villager(villagerId);
    if (!villager) return { ok: false, reason: 'There is no such villager.' };
    const result = this.world.holdVillager(villagerId);
    this.flushSoon();
    if (!result.ok) return { ok: false, reason: capitalise(result.reason) };
    const from = { x: villager.x, y: villager.y };
    this.pickedFrom.set(villagerId, from);
    return { ok: true, from };
  }

  /**
   * Puts a carried villager down: exactly on `tile` if it can stand there, else on the nearest tile
   * within reach that it can, else back where it was picked up. `tile` null cancels the carry.
   * The villager is always let go afterwards.
   */
  drop(villagerId: VillagerId, tile: Point | null): DropReply {
    const world = this.world;
    const from = this.pickedFrom.get(villagerId) ?? (world.villager(villagerId) ?? { x: 0, y: 0 });
    this.pickedFrom.delete(villagerId);
    let reply: DropReply;
    if (tile === null) {
      reply = this.putBack(villagerId, from, 'Put back where it was.');
    } else {
      const exact = world.placeVillager(villagerId, tile.x, tile.y);
      if (exact.ok) {
        reply = { outcome: 'placed', at: exact.at, nearby: exact.nearby };
      } else {
        const near = world.placeableNear(villagerId, tile.x, tile.y, DROP_SEARCH_TILES);
        const placed = near ? world.placeVillager(villagerId, near.x, near.y) : undefined;
        reply = placed?.ok
          ? { outcome: 'nearby', at: placed.at, nearby: placed.nearby, reason: `${capitalise(exact.reason)} Put down on the nearest free tile instead.` }
          : this.putBack(villagerId, from, `${capitalise(exact.reason)} There is no free tile near it, so it went back where it was.`);
      }
    }
    world.releaseVillager(villagerId);
    this.flushSoon();
    return reply;
  }

  /** Picks an animal up with the user's hand: it stays where it is until put down or let go. */
  pickUpAnimal(animalId: string): PickUpReply {
    const animal = this.world.animal(animalId);
    if (!animal) return { ok: false, reason: 'There is no such animal.' };
    const result = this.world.holdAnimal(animalId);
    this.flushSoon();
    if (!result.ok) return { ok: false, reason: capitalise(result.reason) };
    const from = { x: animal.x, y: animal.y };
    this.animalPickedFrom.set(animalId, from);
    return { ok: true, from };
  }

  /**
   * Puts a carried animal down on `tile` if the simulation lets it stand there; otherwise (or with
   * `tile` null) it stays where it was picked up. The animal is always let go afterwards.
   */
  dropAnimal(animalId: string, tile: Point | null): AnimalDropReply {
    const world = this.world;
    const picked = this.animalPickedFrom.get(animalId);
    this.animalPickedFrom.delete(animalId);
    const before = world.animal(animalId);
    const stayed = (reason: string | undefined): AnimalDropReply => {
      const now = world.animal(animalId);
      const at = now ? { x: now.x, y: now.y } : (picked ?? before ?? { x: 0, y: 0 });
      return { outcome: 'returned', at: { x: at.x, y: at.y }, ...(reason ? { reason } : {}) };
    };
    let reply: AnimalDropReply;
    if (tile === null) {
      reply = stayed('Put back where it was.');
    } else {
      const placed = world.placeAnimal(animalId, tile.x, tile.y);
      reply = placed.ok ? { outcome: 'placed', at: { x: placed.at.x, y: placed.at.y } } : stayed(`${capitalise(placed.reason)} It stayed where it was.`);
    }
    world.releaseAnimal(animalId);
    this.flushSoon();
    return reply;
  }

  /**
   * Which of these actions the simulation would accept for the villager now. Asked of the simulation
   * itself: a throwaway copy of the world, restored from its snapshot, is given the very intent and
   * says yes or no through its own validation, so no rule is repeated here and the real world is
   * left untouched.
   */
  availableActions(villagerId: VillagerId, actionIds: readonly string[]): string[] {
    if (!this.world.villager(villagerId)) return [];
    let copy: World;
    try {
      copy = World.restore(structuredClone(this.world.snapshot()));
    } catch (error) {
      this.deps.reportError('Could not copy the world to check what is possible', error);
      return [];
    }
    return actionIds.filter((actionId) => copy.submitIntent({ villagerId, actionId, source: 'user' }).accepted);
  }

  /** Renames the villager in the world, so event summaries and the director use the new name. */
  rename(villagerId: VillagerId, name: string): void {
    if (this.world.villager(villagerId)) {
      this.world.renameVillager(villagerId, name);
      this.flushSoon();
    }
  }

  private putBack(villagerId: VillagerId, from: Point, reason: string): DropReply {
    const spot = this.world.placeableNear(villagerId, from.x, from.y, DROP_SEARCH_TILES);
    const placed = spot ? this.world.placeVillager(villagerId, spot.x, spot.y) : undefined;
    // It was never moved while held, so with nowhere better it simply stays where it stood.
    const villager = this.world.villager(villagerId);
    const at = placed?.ok ? placed.at : { x: villager?.x ?? from.x, y: villager?.y ?? from.y };
    return { outcome: 'returned', at, nearby: placed?.ok ? placed.nearby : [], reason };
  }

  cancelTask(villagerId: VillagerId): WorldIntentReply {
    const result = this.world.cancelTask(villagerId, 'user');
    this.flushSoon();
    return result.ok ? { accepted: true, villagerId, summary: 'Stopped.' } : { accepted: false, reason: capitalise(result.reason) };
  }

  /**
   * The user's choice of sky: holds the weather on a kind at once, or (`automatic`) lets it change
   * by itself again from where it is. The simulation checks the choice; the hold is part of the
   * saved world.
   */
  setWeather(choice: WeatherChoice): EditReply {
    const result = this.world.applyUserEdit(choice === 'automatic' ? { type: 'releaseWeather' } : { type: 'holdWeather', weather: choice });
    this.flushSoon();
    if (!result.ok) return { ok: false, reason: capitalise(result.reason) };
    return { ok: true, summary: choice === 'automatic' ? 'The weather changes by itself again.' : `The weather is held on ${choice}.` };
  }

  setTimeOfDay(choice: TimeOfDayChoice): EditReply {
    const result = this.world.applyUserEdit({ type: 'setTimeOfDay', choice });
    if (!result.ok) return { ok: false, reason: capitalise(result.reason) };
    this.flushSoon();
    void this.save();
    return { ok: true, summary: choice === 'automatic' ? 'The day passes by itself again.' : `Time is held at ${choice}.` };
  }

  /** Switches between survival and creative at once. */
  setGameMode(mode: GameMode): EditReply {
    if (this.world.mode !== mode) {
      this.world.setMode(mode);
      this.flushSoon();
      void this.save();
    }
    return { ok: true, summary: mode === 'survival' ? 'Survival: villagers build with the wood and stone they gather.' : 'Creative: everything is placed at once and free.' };
  }

  /**
   * Resource totals and site statuses are read off the world rather than its events (stock moves
   * in many ways); what differs from the last reading becomes changes for the view.
   */
  private totalsChanged(): WorldChange[] {
    const world = this.world;
    const changes: WorldChange[] = [];
    const resources = worldResourceCounts(world);
    if (this.lastResources === undefined || this.lastResources.wood !== resources.wood || this.lastResources.stone !== resources.stone || JSON.stringify(this.lastResources.stored) !== JSON.stringify(resources.stored)) {
      if (this.lastResources !== undefined) changes.push({ type: 'resources', resources: { ...resources } });
      this.lastResources = resources;
    }
    for (const view of world.villagers()) {
      const cargo = villagerCargo(world, view);
      const key = JSON.stringify(cargo);
      if (this.lastCargo.get(view.id) !== key) {
        if (this.lastCargo.has(view.id) || cargo.bag > 0 || cargo.cart !== undefined) changes.push({ type: 'cargo', villagerId: view.id, cargo });
        this.lastCargo.set(view.id, key);
      }
    }
    const statuses = world.siteStatuses();
    changes.push(...statusChanges(this.lastStatuses, statuses, (id) => world.map.featureById(id)?.site !== undefined));
    this.lastStatuses = statuses;
    return changes;
  }

  /** Marks a villager busy (agent work, asleep) or free for village life. Idempotent. */
  setBusy(villagerId: VillagerId, busy: boolean, reason: string): void {
    const current = this.world.villager(villagerId);
    if (!current || (current.busy !== null) === busy) {
      return;
    }
    this.world.setVillagerBusy(villagerId, busy, reason);
    this.flushSoon();
  }

  /** Sends a villager somewhere with the user's authority; failures are silent (it simply stays). */
  sendTo(villagerId: VillagerId, tile: Point): void {
    this.world.submitIntent({ villagerId, actionId: 'go_to', target: { type: 'tile', x: tile.x, y: tile.y }, source: 'user' });
    this.flushSoon();
  }

  /**
   * A dry, open tile near the village centre that none of `taken` stands on: where a villager doing
   * agent work goes to stand, so working villagers gather in one place rather than mid-forest.
   */
  workSpot(taken: readonly Point[]): Point {
    const map = this.world.map;
    const occupied = new Set(taken.map((p) => `${p.x},${p.y}`));
    const kinds = this.world.kinds.features;
    const open = (x: number, y: number): boolean => {
      if (!map.inBounds(x, y) || map.waterAt(x, y) > 0 || occupied.has(`${x},${y}`)) return false;
      const feature = map.featureAt(x, y);
      return !feature || !kinds.get(feature.kind)?.blocksMovement;
    };
    const { x: cx, y: cy } = this.centre;
    const limit = Math.max(map.width, map.height);
    // Every other tile, so neighbours stand a step apart instead of shoulder to shoulder.
    for (let r = 0; r < limit; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r || (dx + dy) % 2 !== 0) continue;
          if (open(cx + dx, cy + dy)) return { x: cx + dx, y: cy + dy };
        }
      }
    }
    return { x: cx, y: cy };
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) {
      return;
    }
    this.visible = visible;
    if (this.running) {
      // Re-arm at the new rate; on becoming visible, tick at once so the view catches up quickly.
      this.cancelTick?.();
      this.armTick(visible ? 0 : this.options.hiddenTickMs);
    }
  }

  /** The library entry most recently loaded, if it still exists. */
  get currentMapId(): string | undefined {
    return this.currentMapIdValue;
  }

  /** Generates an unbuilt environment with the current theme. */
  randomMap(seed?: string): ReturnType<World['snapshotMap']> {
    const numeric = seed !== undefined && /^(0|[1-9][0-9]*)$/.test(seed) ? Number(seed) : undefined;
    return World.generate({
      seed: numeric !== undefined && Number.isSafeInteger(numeric) && numeric <= 0xffffffff
        ? numeric : seed ?? this.deps.newSeed(),
      theme: this.world.theme, mode: this.world.mode, villagerCount: 0,
    }).snapshotMap();
  }

  /** Installs a prepared map and queues the live save. */
  async replaceMap(replacement: World, id?: string): Promise<void> {
    this.currentMapIdValue = id;
    this.world.announceMapChange(replacement);
    if (!await this.save()) throw new Error('The map changed, but the live town could not be saved to disk.');
  }

  private async restore(): Promise<World | undefined> {
    try {
      const saved = await this.deps.store.load();
      if (saved === undefined) return undefined;
      const restored = World.restore(saved);
      const world = restored.growMap();
      if (world !== restored || restored.restoreReport().length > 0) this.deps.store.keepOriginal?.();
      const id = (saved as { currentMapId?: unknown }).currentMapId;
      this.currentMapIdValue = typeof id === 'string' ? id : undefined;
      this.deps.log(`World restored (seed ${String(world.seed)}, ${world.villagers().length} villagers).`);
      return world;
    } catch (error) {
      this.deps.reportError('The saved world could not be opened', error);
      const aside = await this.deps.store.setAside?.();
      if (aside) this.deps.recoveryNotice?.(`The old town could not be opened and was kept at ${aside}.`);
      return undefined;
    }
  }

  private generate(): World {
    const seed = this.deps.newSeed();
    const generated = World.generate({ seed, villagerCount: this.options.population });
    const world = this.deps.prepare?.(generated) ?? generated;
    this.deps.log(`World created (seed ${String(seed)}, ${world.map.width}x${world.map.height} tiles, ${world.villagers().length} villagers).`);
    return world;
  }

  private handleSimEvent(event: SimEvent): void {
    if (event.type === 'mapChanged') {
      this.unsubscribeWorld?.();
      this.worldValue = event.world;
      this.unsubscribeWorld = event.world.on((next) => this.handleSimEvent(next));
      this.centre = event.world.snapshot().start;
      this.pending = [];
      this.pickedFrom.clear();
      this.animalPickedFrom.clear();
      this.lastCargo.clear();
      this.lastResources = worldResourceCounts(event.world);
      this.lastStatuses = event.world.siteStatuses();
      const update: WorldUpdate = { timeMs: event.timeMs, replacement: this.view(), changes: [] };
      for (const listener of this.listeners) listener(update);
    }
    if (event.type === 'villagerRemoved') this.lastCargo.delete(event.villagerId);
    this.pending.push(...translateEvent(event, (id) => this.villagerById(id), (id) => this.world.map.featureById(id), (id) => this.animalById(id)));
    for (const listener of this.simListeners) {
      listener(event);
    }
  }

  private armTick(delayMs: number): void {
    this.cancelTick = this.deps.scheduler.schedule(delayMs, () => this.tick());
  }

  private tick(): void {
    this.cancelTick = undefined;
    if (!this.running) {
      return;
    }
    const now = this.deps.now();
    const elapsed = Math.min(this.options.maxStepMs, Math.max(0, now - this.lastTickAt));
    this.lastTickAt = now;
    try {
      if (elapsed > 0) {
        this.world.step(elapsed);
      }
    } catch (error) {
      // A simulation bug must not stop the app; report it and keep ticking.
      this.deps.reportError('The world simulation failed a tick', error);
    }
    this.flush(now);
    if (now - this.lastSavedAt >= this.options.saveEveryMs) {
      this.lastSavedAt = now;
      void this.save();
    }
    this.armTick(this.visible ? this.options.visibleTickMs : this.options.hiddenTickMs);
  }

  /** Sends what an edit changed to the view right away, so editing feels immediate. */
  flushNow(): void {
    this.flushSoon();
  }

  /** Sends what changed outside a tick (a command) right away rather than at the next tick. */
  private flushSoon(): void {
    this.flush(this.deps.now());
  }

  private flush(now: number): void {
    this.pending.push(...this.totalsChanged());
    if (this.pending.length === 0 && now - this.lastSentAt < this.options.heartbeatMs) {
      return;
    }
    const update: WorldUpdate = { timeMs: this.world.timeMs, changes: this.pending };
    this.pending = [];
    this.lastSentAt = now;
    for (const listener of this.listeners) {
      listener(update);
    }
  }

  private async save(): Promise<boolean> {
    let snapshot: unknown;
    try {
      snapshot = { ...this.world.snapshot(), currentMapId: this.currentMapIdValue };
    } catch (error) {
      this.deps.reportError('Could not take a snapshot of the world', error);
      return false;
    }
    const written = this.saveQueue
      .then(() => this.deps.store.save(snapshot))
      .then(() => {
        if (!this.savedOnce) {
          this.savedOnce = true;
          this.deps.log('World snapshot saved.');
        }
        return true;
      })
      .catch((error: unknown) => {
        this.deps.reportError('Could not save the world', error);
        return false;
      });
    this.saveQueue = written.then(() => undefined);
    return written;
  }

  private animalById(id: string): WorldAnimal | undefined {
    const view = this.world.animal(id);
    return view ? animalOf(view, null) : undefined;
  }

  private villagerById(id: VillagerId): WorldVillager | undefined {
    return worldVillagers(this.world).find((v) => v.id === id);
  }

  private targetPoint(target: WorldTarget | undefined): Point | undefined {
    if (!target) return undefined;
    switch (target.type) {
      case 'tile':
        return { x: target.x, y: target.y };
      case 'feature': {
        const feature = this.world.map.featureById(target.featureId);
        return feature ? { x: feature.x, y: feature.y } : undefined;
      }
      case 'villager': {
        const villager = this.world.villager(target.villagerId);
        return villager ? { x: villager.x, y: villager.y } : undefined;
      }
      case 'none':
        return undefined;
    }
  }

  /** Villagers free for a new task, nearest first: not busy with agent work and not on a task the user gave. */
  private freeVillagersNear(point: Point | undefined): VillagerId[] {
    const free = this.world.villagers().filter((v) => v.busy === null && v.task?.source !== 'user');
    const distance = (v: SimVillager): number => (point ? Math.max(Math.abs(v.x - point.x), Math.abs(v.y - point.y)) : 0);
    return free
      .sort((a, b) => distance(a) - distance(b))
      .slice(0, CANDIDATES_TRIED)
      .map((v) => v.id);
  }
}

function toIntentTarget(target: WorldTarget | undefined): IntentTarget | undefined {
  if (!target) return undefined;
  switch (target.type) {
    case 'none':
      return { type: 'none' };
    case 'tile':
      return { type: 'tile', x: target.x, y: target.y };
    case 'feature':
      return { type: 'feature', featureId: target.featureId };
    case 'villager':
      return { type: 'villager', villagerId: target.villagerId };
  }
}

function capitalise(text: string): string {
  const trimmed = text.trim();
  const sentence = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}
