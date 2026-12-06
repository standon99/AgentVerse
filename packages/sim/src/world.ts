import { ActionCatalog } from './actions/action-catalog.js';
import type { ActionDefinition, Intent, IntentResult } from './actions/action-types.js';
import { IntentValidator, mayReplace } from './actions/intent-validator.js';
import type { RuleRegistries } from './actions/rules.js';
import type { SimServices } from './actions/sim-services.js';
import { AutonomyPlanner, type AutonomyOption, type AutonomyState } from './autonomy/autonomy-planner.js';
import { EventBus } from './core/event-bus.js';
import { formatPoint, normalizeRect, type Point, type Rect } from './core/geometry.js';
import { IdSource } from './core/id-source.js';
import { SeededRandom } from './core/random.js';
import type { IntentSource, SimEvent } from './events.js';
import { WILD_MEADOW, type WorldTheme } from './generation/theme.js';
import { WorldGenerator } from './generation/world-generator.js';
import { ActionDescriber, type ActionDescription } from './llm/action-describer.js';
import { DigestBuilder } from './llm/digest.js';
import { parseDirectorPlan } from './llm/director-plan.js';
import { readSnapshot, SNAPSHOT_FORMAT, SNAPSHOT_VERSION, type WorldSnapshot } from './persistence/snapshot.js';
import { Pathfinder, WorldWalkability } from './villagers/pathfinder.js';
import { TaskRunner } from './villagers/task-runner.js';
import { NEED_DRIFT_PER_SECOND, NEED_IDS, Villager, type VillagerState, type VillagerView } from './villagers/villager.js';
import { WaterSystem, type WaterField } from './water/water-system.js';
import { createDefaultKinds, hasTag, type KindRegistries } from './world/kinds.js';
import { defaultLandmarkDetectors, LandmarkIndex, type Landmark, type LandmarkDetector } from './world/landmarks.js';
import type { MapView } from './world/map-view.js';
import { NatureSystem, type NatureState } from './world/nature.js';
import { ProtectionPolicy, type ProtectedZone } from './world/protection.js';
import { DEFAULT_CLOCK, SimClock, type ClockConfig, type DayPhase } from './world/sim-clock.js';
import { TileGrid, type FeatureView } from './world/tile-grid.js';
import { WorldEditor } from './world/world-editor.js';

/** Code-supplied extensions. Must be the same when restoring a snapshot as when it was made. */
export interface WorldExtensions {
  readonly kinds?: KindRegistries;
  readonly actions?: readonly ActionDefinition[];
  readonly rules?: RuleRegistries;
  readonly autonomyOptions?: readonly AutonomyOption[];
  readonly landmarkDetectors?: readonly LandmarkDetector[];
}

export interface WorldOptions extends WorldExtensions {
  readonly seed: number | string;
  readonly width?: number;
  readonly height?: number;
  readonly theme?: WorldTheme;
  readonly villagerCount?: number;
  readonly clock?: Partial<ClockConfig>;
  readonly autonomy?: { readonly enabled?: boolean; readonly intervalMs?: number };
}

/** A hand-built map, mainly for tests and tools: the grid as made, plus who stands where. */
export interface WorldParts extends WorldExtensions {
  readonly seed: number | string;
  readonly grid: TileGrid;
  readonly ids?: IdSource;
  readonly theme?: WorldTheme;
  readonly villagers?: readonly { readonly id: string; readonly name: string; readonly at: Point }[];
  readonly treeTarget?: number;
  readonly clock?: Partial<ClockConfig>;
  readonly autonomy?: { readonly enabled?: boolean; readonly intervalMs?: number };
}

/** Changes only the user may make directly, without a villager: painting, placing, protecting. */
export type UserEdit =
  | { readonly type: 'placeFeature'; readonly x: number; readonly y: number; readonly kind: string }
  | { readonly type: 'removeFeature'; readonly x: number; readonly y: number }
  | { readonly type: 'setGround'; readonly x: number; readonly y: number; readonly ground: string }
  | { readonly type: 'setElevation'; readonly x: number; readonly y: number; readonly elevation: number }
  | { readonly type: 'protectZone'; readonly id: string; readonly label: string; readonly rect: Rect }
  | { readonly type: 'unprotectZone'; readonly id: string };

export type EditResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Where a placed villager now stands and who is close by (for a later "share context" gesture). */
export type PlaceResult =
  | { readonly ok: true; readonly at: Point; readonly nearby: readonly string[] }
  | { readonly ok: false; readonly reason: string };

/** Villagers this close (in tiles, any direction) to a drop count as nearby. */
export const NEARBY_TILES = 2;
/** Longest villager name accepted by `renameVillager`. */
export const MAX_NAME_LENGTH = 40;

/** Ticks longer than this are split, so a large `step` behaves like many small ones. */
const MAX_TICK_MS = 250;
const NATURE = { growthEveryMs: 1000, spreadEveryMs: 10_000 };
const MAX_NOTES = 10;

interface WorldInit {
  readonly seed: number | string;
  readonly theme: WorldTheme;
  readonly grid: TileGrid;
  readonly ids: IdSource;
  readonly clock: SimClock;
  readonly rng: SeededRandom;
  readonly zones: readonly ProtectedZone[];
  readonly villagers: readonly VillagerState[];
  readonly start: Point;
  readonly treeTarget: number;
  readonly nature?: NatureState;
  readonly autonomy?: AutonomyState;
  readonly notes: readonly string[];
  readonly lastPhase?: DayPhase;
  readonly mapVersion?: number;
  readonly ext: WorldExtensions;
}

/**
 * The village world. Deterministic: the same seed and the same calls (intents, edits, steps of
 * the same sizes) give the same state. Time moves only through `step`.
 *
 * Villagers change the world only through `submitIntent`, from the user, the director or
 * autonomy alike, and every intent is validated against the live world first.
 */
export class World {
  readonly seed: number | string;
  readonly theme: WorldTheme;
  readonly kinds: KindRegistries;
  readonly catalog: ActionCatalog;
  readonly clock: SimClock;
  readonly autonomy: AutonomyPlanner;
  private readonly grid: TileGrid;
  private readonly bus = new EventBus<SimEvent>();
  private readonly rng: SeededRandom;
  private readonly ids: IdSource;
  private readonly editor: WorldEditor;
  private readonly protection: ProtectionPolicy;
  private readonly landmarkIndex: LandmarkIndex;
  private readonly villagerMap = new Map<string, Villager>();
  private readonly validator: IntentValidator;
  private readonly runner: TaskRunner;
  private readonly nature: NatureSystem;
  private readonly sim: SimServices;
  private readonly start: Point;
  private readonly treeTarget: number;
  private readonly notes: string[];
  private lastPhase: DayPhase;

  private constructor(init: WorldInit) {
    this.seed = init.seed;
    this.theme = init.theme;
    this.kinds = init.ext.kinds ?? createDefaultKinds();
    this.catalog = new ActionCatalog(this.kinds, init.ext.actions, init.ext.rules);
    this.grid = init.grid;
    this.ids = init.ids;
    this.clock = init.clock;
    this.rng = init.rng;
    this.start = init.start;
    this.treeTarget = init.treeTarget;
    this.notes = [...init.notes];
    this.editor = new WorldEditor({ grid: this.grid, kinds: this.kinds, water: new WaterSystem(), bus: this.bus, clock: this.clock, rng: this.rng, ids: this.ids });
    // Water is derived from terrain, never stored; compute it before anything looks.
    this.editor.recomputeWater();
    // Restored worlds carry on the change counter, so movement plans compare exactly as before saving.
    if (init.mapVersion !== undefined) this.grid.restoreVersion(init.mapVersion);
    this.protection = new ProtectionPolicy(this.grid, init.zones);
    this.landmarkIndex = new LandmarkIndex(
      () => ({ grid: this.grid, kinds: this.kinds, water: this.editor.waterField }),
      init.ext.landmarkDetectors ?? defaultLandmarkDetectors(),
      this.theme.landmarkLabels,
    );
    for (const state of init.villagers) this.villagerMap.set(state.id, new Villager(state));
    const walk = new WorldWalkability(this.grid, this.kinds);
    this.sim = {
      grid: this.grid,
      kinds: this.kinds,
      editor: this.editor,
      protection: this.protection,
      clock: this.clock,
      rng: this.rng,
      walk,
      pathfinder: new Pathfinder(walk),
      landmarks: this.landmarkIndex,
      villagers: this.villagerMap,
    };
    this.validator = new IntentValidator(this.sim, this.catalog);
    this.runner = new TaskRunner({ sim: this.sim, catalog: this.catalog, validator: this.validator, bus: this.bus, ids: this.ids, note: (line) => this.note(line) });
    this.nature = new NatureSystem(this.sim, { ...NATURE, maxTrees: Math.ceil(this.treeTarget * this.theme.forest.maxGrowth) }, init.nature);
    const autonomyDeps = {
      sim: this.sim,
      submit: (intent: Intent) => this.submitIntent(intent),
      treeCount: () => this.nature.treeCount(),
      treeTarget: () => this.treeTarget,
      ...(init.ext.autonomyOptions !== undefined ? { options: init.ext.autonomyOptions } : {}),
      ...(init.autonomy !== undefined ? { state: init.autonomy } : {}),
    };
    this.autonomy = new AutonomyPlanner(autonomyDeps);
    this.lastPhase = init.lastPhase ?? this.clock.phase;
  }

  /** Generates a new world from a seed and a theme. */
  static generate(options: WorldOptions): World {
    const theme = options.theme ?? WILD_MEADOW;
    const kinds = options.kinds ?? createDefaultKinds();
    const count = options.villagerCount ?? 8;
    const generated = new WorldGenerator().generate({
      width: options.width ?? 64,
      height: options.height ?? 40,
      seed: options.seed,
      theme,
      kinds,
      villagerCount: count,
    });
    const names = theme.villagerNames;
    const villagers = generated.spawnPoints.map((at, i) => {
      const base = names[i % names.length] ?? `Villager`;
      const name = i < names.length ? base : `${base} ${Math.floor(i / names.length) + 1}`;
      return Villager.create(name.toLowerCase().replace(/[^a-z0-9]+/g, '_'), name, at).toState();
    });
    const world = new World({
      seed: options.seed,
      theme,
      grid: generated.grid,
      ids: generated.ids,
      clock: new SimClock({ ...DEFAULT_CLOCK, ...options.clock }),
      rng: new SeededRandom(options.seed).fork('runtime'),
      zones: [],
      villagers,
      start: generated.start,
      treeTarget: generated.treeTarget,
      notes: [],
      ext: { ...options, kinds },
    });
    world.configureAutonomy(options.autonomy);
    return world;
  }

  /** Builds a world around a hand-made grid. Features already on the grid are kept as they are. */
  static fromParts(parts: WorldParts): World {
    const grid = parts.grid;
    let trees = 0;
    const kinds = parts.kinds ?? createDefaultKinds();
    for (const f of grid.allFeatures()) {
      const kind = kinds.features.get(f.kind);
      if (kind !== undefined && hasTag(kind, 'tree')) trees++;
    }
    const villagers = (parts.villagers ?? []).map((v) => Villager.create(v.id, v.name, v.at).toState());
    const world = new World({
      seed: parts.seed,
      theme: parts.theme ?? WILD_MEADOW,
      grid,
      ids: parts.ids ?? new IdSource({ f: highestNumber(grid.allFeatures().map((f) => f.id), 'f') }),
      clock: new SimClock({ ...DEFAULT_CLOCK, ...parts.clock }),
      rng: new SeededRandom(parts.seed).fork('runtime'),
      zones: [],
      villagers,
      start: villagers[0] !== undefined ? { x: villagers[0].x, y: villagers[0].y } : { x: Math.floor(grid.width / 2), y: Math.floor(grid.height / 2) },
      treeTarget: parts.treeTarget ?? trees,
      notes: [],
      ext: { ...parts, kinds },
    });
    world.configureAutonomy(parts.autonomy);
    return world;
  }

  /** Continues a world from `snapshot()`. Extensions must match those the world was made with. */
  static restore(raw: unknown, ext: WorldExtensions = {}): World {
    const s = readSnapshot(raw);
    const grid = new TileGrid(s.width, s.height, s.ground.palette[0] ?? 'grass');
    s.ground.tiles.forEach((p, i) => {
      const { x, y } = grid.pointOf(i);
      grid.setGround(x, y, s.ground.palette[p] ?? 'grass');
      grid.setElevation(x, y, s.elevation[i] ?? 0);
    });
    for (const i of s.userTiles) {
      const { x, y } = grid.pointOf(i);
      grid.markUserTile(x, y, true);
    }
    for (const f of s.features) grid.addFeature({ ...f });
    const rng = new SeededRandom(0);
    rng.state = s.rngState;
    return new World({
      seed: s.seed,
      theme: s.theme,
      grid,
      ids: new IdSource(s.ids),
      clock: new SimClock({ dayLengthMs: s.clock.dayLengthMs, startHour: s.clock.startHour }, s.clock.timeMs),
      rng,
      zones: s.zones,
      villagers: s.villagers,
      start: s.start,
      treeTarget: s.treeTarget,
      nature: s.nature,
      autonomy: s.autonomy,
      notes: s.notes,
      lastPhase: s.lastPhase,
      mapVersion: s.mapVersion,
      ext,
    });
  }

  // ---- Time ---------------------------------------------------------------------------------

  /** Advances the world by `deltaMs` of simulated time. */
  step(deltaMs: number): void {
    if (!(deltaMs >= 0) || !Number.isFinite(deltaMs)) throw new Error(`step needs a finite, non-negative duration, got ${deltaMs}.`);
    let remaining = deltaMs;
    while (remaining > 0) {
      const dt = Math.min(remaining, MAX_TICK_MS);
      remaining -= dt;
      this.tick(dt);
    }
  }

  get timeMs(): number {
    return this.clock.timeMs;
  }

  private tick(dt: number): void {
    this.clock.advance(dt);
    const now = this.clock.timeMs;
    for (const v of this.villagerMap.values()) {
      for (const need of NEED_IDS) v.changeNeed(need, (NEED_DRIFT_PER_SECOND[need] * dt) / 1000);
      this.runner.update(v, now);
    }
    this.nature.update(now);
    this.autonomy.update(now);
    const phase = this.clock.phase;
    if (phase !== this.lastPhase) {
      this.lastPhase = phase;
      this.bus.emit({ type: 'dayPhaseChanged', timeMs: now, day: this.clock.day, phase });
      if (phase === 'dawn' || phase === 'dusk') this.note(`${phase === 'dawn' ? 'Dawn' : 'Dusk'} of day ${this.clock.day + 1}`);
    }
  }

  // ---- The single entry point for villager actions ------------------------------------------

  /** Validates an intent against the live world and starts it, or explains why not. */
  submitIntent(intent: Intent): IntentResult {
    const verdict = this.validator.validate(intent);
    const timeMs = this.clock.timeMs;
    if (!verdict.ok) {
      this.bus.emit({ type: 'intentRejected', timeMs, villagerId: intent.villagerId, actionId: intent.actionId, source: intent.source, code: verdict.code, reason: verdict.reason });
      return { accepted: false, code: verdict.code, reason: verdict.reason };
    }
    const { villager, action, candidate, path } = verdict.approved;
    const intentId = this.runner.start(verdict.approved, intent.source);
    this.bus.emit({ type: 'intentAccepted', timeMs, intentId, villagerId: villager.id, actionId: action.id, source: intent.source });
    const walk = path.length === 0 ? '' : ` after a ${path.length}-step walk`;
    const on = candidate.target.focus === null && candidate.target.villagerId === null ? '' : `: ${candidate.label}`;
    return { accepted: true, intentId, villagerId: villager.id, actionId: action.id, summary: `${villager.name} will ${action.title.toLowerCase()}${on}${walk}` };
  }

  /**
   * Parses a director reply (`{ "intents": [ { "villager", "action", "target" } ] }`, as described
   * by `describeActions().intentSchema`) and submits each intent with source `director`.
   */
  submitDirectorPlan(plan: unknown): { readonly results: readonly IntentResult[]; readonly errors: readonly string[] } {
    const parsed = parseDirectorPlan(plan);
    return { results: parsed.intents.map((i) => this.submitIntent(i)), errors: parsed.errors };
  }

  /** Stops a villager's current task. A source may cancel only what it could have replaced. */
  cancelTask(villagerId: string, source: IntentSource): EditResult {
    const v = this.villagerMap.get(villagerId);
    if (v === undefined) return { ok: false, reason: `there is no villager "${villagerId}"` };
    if (v.task === null) return { ok: true };
    if (v.task.source !== source && !mayReplace(source, v.task.source)) return { ok: false, reason: `${v.name}'s task came from ${v.task.source}` };
    this.runner.end(v, 'cancelled', `cancelled by ${source}`);
    return { ok: true };
  }

  /**
   * Marks a villager as doing real agent work for the user (or done with it). While busy, only the
   * user can give it tasks; anything else it was doing stops.
   */
  setVillagerBusy(villagerId: string, busy: boolean, reason = 'working on a task'): void {
    const v = this.villagerMap.get(villagerId);
    if (v === undefined) throw new Error(`There is no villager "${villagerId}".`);
    v.busy = busy ? { reason } : null;
    if (busy && v.task !== null && v.task.source !== 'user') this.runner.end(v, 'cancelled', `${v.name} was called to work for the user`);
    this.bus.emit({ type: 'villagerBusyChanged', timeMs: this.clock.timeMs, villagerId, busy, reason: busy ? reason : null });
  }

  // ---- The user's hand: pick up, put down, let go ------------------------------------------

  /**
   * The user picks a villager up. Its task is cancelled and it stops where it is; until it is
   * released, nobody (the user's own intents included) can give it a task. Holding is not saved.
   */
  holdVillager(villagerId: string): EditResult {
    const v = this.villagerMap.get(villagerId);
    if (v === undefined) return { ok: false, reason: `there is no villager "${villagerId}"` };
    if (v.held) return { ok: true };
    if (v.task !== null) this.runner.end(v, 'cancelled', `${v.name} was picked up by the user`);
    v.held = true;
    this.bus.emit({ type: 'villagerHeld', timeMs: this.clock.timeMs, villagerId, held: true, at: v.position });
    return { ok: true };
  }

  /**
   * Puts a held villager down on a tile. The tile must be on the map, walkable, dry and not
   * already stood on. Its walk is cleared, so it starts afresh from the new tile.
   */
  placeVillager(villagerId: string, x: number, y: number): PlaceResult {
    const v = this.villagerMap.get(villagerId);
    if (v === undefined) return { ok: false, reason: `there is no villager "${villagerId}"` };
    if (!v.held) return { ok: false, reason: `${v.name} has to be picked up first` };
    const why = this.whyNotPlaceable(v, x, y);
    if (why !== null) return { ok: false, reason: why };
    const from = v.position;
    v.movement = null;
    v.x = x;
    v.y = y;
    const nearby = this.villagersNear({ x, y }, v.id);
    this.bus.emit({ type: 'villagerPlaced', timeMs: this.clock.timeMs, villagerId, from, at: { x, y }, nearby });
    return { ok: true, at: { x, y }, nearby };
  }

  /** The user lets go. Village life (or the director) may give it tasks again. */
  releaseVillager(villagerId: string): EditResult {
    const v = this.villagerMap.get(villagerId);
    if (v === undefined) return { ok: false, reason: `there is no villager "${villagerId}"` };
    if (!v.held) return { ok: true };
    v.held = false;
    this.bus.emit({ type: 'villagerHeld', timeMs: this.clock.timeMs, villagerId, held: false, at: v.position });
    return { ok: true };
  }

  /**
   * The nearest tile within `radius` where the villager could be put down, searching outwards
   * ring by ring in a fixed order; null when there is none.
   */
  placeableNear(villagerId: string, x: number, y: number, radius: number): Point | null {
    const v = this.villagerMap.get(villagerId);
    if (v === undefined) return null;
    for (let r = 0; r <= radius; r++) {
      let best: Point | null = null;
      let bestD = Infinity;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const d = dx * dx + dy * dy;
          if (d < bestD && this.whyNotPlaceable(v, x + dx, y + dy) === null) {
            best = { x: x + dx, y: y + dy };
            bestD = d;
          }
        }
      }
      if (best !== null) return best;
    }
    return null;
  }

  /** Renames a villager; the digest and the director see the new name from now on. */
  renameVillager(villagerId: string, name: string): EditResult {
    const v = this.villagerMap.get(villagerId);
    if (v === undefined) return { ok: false, reason: `there is no villager "${villagerId}"` };
    const clean = name.trim().replace(/\s+/g, ' ');
    if (clean === '') return { ok: false, reason: 'a name needs some text' };
    if (clean.length > MAX_NAME_LENGTH) return { ok: false, reason: `a name may be at most ${MAX_NAME_LENGTH} characters` };
    if (clean === v.name) return { ok: true };
    v.name = clean;
    this.bus.emit({ type: 'villagerRenamed', timeMs: this.clock.timeMs, villagerId, name: clean });
    return { ok: true };
  }

  private whyNotPlaceable(v: Villager, x: number, y: number): string | null {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !this.grid.inBounds(x, y)) return `tile ${x},${y} is off the map`;
    if (!this.sim.walk.isWalkable(x, y)) return `${v.name} cannot stand on ${x},${y}`;
    if (this.grid.waterAt(x, y) > 0) return `${x},${y} is under water`;
    for (const other of this.villagerMap.values()) {
      if (other !== v && other.x === x && other.y === y) return `${other.name} is already standing on ${x},${y}`;
    }
    return null;
  }

  /** Other villagers within `NEARBY_TILES` of a point, nearest first (ties by id, so it is deterministic). */
  private villagersNear(p: Point, except: string): string[] {
    return [...this.villagerMap.values()]
      .filter((o) => o.id !== except && Math.max(Math.abs(o.x - p.x), Math.abs(o.y - p.y)) <= NEARBY_TILES)
      .map((o) => ({ id: o.id, d: (o.x - p.x) ** 2 + (o.y - p.y) ** 2 }))
      .sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((o) => o.id);
  }

  addVillager(id: string, name: string, at?: Point): VillagerView {
    if (this.villagerMap.has(id)) throw new Error(`Villager ${id} already exists.`);
    const spot = at ?? this.freeSpotNear(this.start);
    const v = Villager.create(id, name, spot);
    this.villagerMap.set(id, v);
    this.bus.emit({ type: 'villagerAdded', timeMs: this.clock.timeMs, villagerId: id, name, at: spot });
    return v.view(this.clock.timeMs, this.activityOf(v));
  }

  removeVillager(id: string): boolean {
    const v = this.villagerMap.get(id);
    if (v === undefined) return false;
    this.runner.end(v, 'cancelled', `${v.name} left the village`);
    for (const other of this.villagerMap.values()) if (other.task?.target.villagerId === id) this.runner.end(other, 'cancelled', `${v.name} left the village`);
    this.villagerMap.delete(id);
    this.bus.emit({ type: 'villagerRemoved', timeMs: this.clock.timeMs, villagerId: id });
    return true;
  }

  // ---- Direct user edits --------------------------------------------------------------------

  /** Applies a change the user makes by hand. Whatever it touches becomes the user's, protected from everyone else. */
  applyUserEdit(edit: UserEdit): EditResult {
    const inBounds = (x: number, y: number): boolean => Number.isInteger(x) && Number.isInteger(y) && this.grid.inBounds(x, y);
    switch (edit.type) {
      case 'placeFeature': {
        if (!inBounds(edit.x, edit.y)) return { ok: false, reason: `tile ${edit.x},${edit.y} is off the map` };
        if (!this.kinds.features.has(edit.kind)) return { ok: false, reason: `unknown feature kind "${edit.kind}"` };
        const existing = this.grid.featureAt(edit.x, edit.y);
        if (existing !== undefined) this.editor.changeFeature(existing, null, 'user');
        this.editor.placeFeature(edit.x, edit.y, edit.kind, 'user');
        return { ok: true };
      }
      case 'removeFeature': {
        if (!inBounds(edit.x, edit.y)) return { ok: false, reason: `tile ${edit.x},${edit.y} is off the map` };
        const f = this.grid.featureAt(edit.x, edit.y);
        if (f === undefined) return { ok: false, reason: `nothing to remove at ${edit.x},${edit.y}` };
        this.editor.changeFeature(f, null, 'user');
        this.grid.markUserTile(edit.x, edit.y, true);
        return { ok: true };
      }
      case 'setGround':
        if (!inBounds(edit.x, edit.y)) return { ok: false, reason: `tile ${edit.x},${edit.y} is off the map` };
        if (!this.kinds.ground.has(edit.ground)) return { ok: false, reason: `unknown ground kind "${edit.ground}"` };
        this.editor.setGround(edit.x, edit.y, edit.ground, 'user');
        return { ok: true };
      case 'setElevation':
        if (!inBounds(edit.x, edit.y)) return { ok: false, reason: `tile ${edit.x},${edit.y} is off the map` };
        this.editor.setElevation(edit.x, edit.y, edit.elevation, 'user');
        return { ok: true };
      case 'protectZone':
        if (this.protection.zones().some((z) => z.id === edit.id)) return { ok: false, reason: `zone ${edit.id} already exists` };
        this.protection.addZone({ id: edit.id, label: edit.label, rect: normalizeRect(edit.rect) });
        this.bus.emit({ type: 'zoneChanged', timeMs: this.clock.timeMs, zoneId: edit.id, protectedNow: true });
        return { ok: true };
      case 'unprotectZone':
        if (!this.protection.removeZone(edit.id)) return { ok: false, reason: `there is no zone ${edit.id}` };
        this.bus.emit({ type: 'zoneChanged', timeMs: this.clock.timeMs, zoneId: edit.id, protectedNow: false });
        return { ok: true };
    }
  }

  // ---- Reading ------------------------------------------------------------------------------

  /** Subscribes to every simulation event. Returns an unsubscribe function. */
  on(listener: (event: SimEvent) => void): () => void {
    return this.bus.subscribe(listener);
  }

  get map(): MapView {
    return this.grid;
  }

  get water(): WaterField | null {
    return this.editor.waterField;
  }

  /**
   * What the water would look like if the given tiles held these features instead (null = empty),
   * without changing anything. Lets a director or a tool ask "where would a dam here send the
   * stream?" before committing a villager to it.
   */
  previewWater(changes: readonly { readonly x: number; readonly y: number; readonly kind: string | null }[]): WaterField {
    const overrides = new Map<number, string | null>();
    for (const c of changes) {
      if (!this.grid.inBounds(c.x, c.y)) throw new Error(`Tile ${c.x},${c.y} is off the map.`);
      if (c.kind !== null) this.kinds.features.require(c.kind);
      overrides.set(this.grid.index(c.x, c.y), c.kind);
    }
    return this.editor.previewWater(overrides);
  }

  villagers(): VillagerView[] {
    return [...this.villagerMap.values()].map((v) => v.view(this.clock.timeMs, this.activityOf(v)));
  }

  villager(id: string): VillagerView | undefined {
    const v = this.villagerMap.get(id);
    return v === undefined ? undefined : v.view(this.clock.timeMs, this.activityOf(v));
  }

  features(): FeatureView[] {
    return this.grid.allFeatures().map((f) => ({ ...f }));
  }

  landmarks(): readonly Landmark[] {
    return this.landmarkIndex.all();
  }

  zones(): readonly ProtectedZone[] {
    return this.protection.zones();
  }

  /** Number of trees of every stage, and the size scripted life steers towards. */
  forest(): { readonly trees: number; readonly target: number } {
    return { trees: this.nature.treeCount(), target: this.treeTarget };
  }

  /** The action catalogue for an LLM, plus a JSON Schema for a list of intents over what exists now. */
  describeActions(): ActionDescription {
    return new ActionDescriber(this.catalog).describe({
      villagerIds: [...this.villagerMap.keys()],
      landmarkIds: this.landmarkIndex.all().map((l) => l.id),
      width: this.grid.width,
      height: this.grid.height,
    });
  }

  /** A compact world summary for an LLM. */
  digest(): string {
    return new DigestBuilder({
      theme: this.theme,
      clock: this.clock,
      grid: this.grid,
      kinds: this.kinds,
      water: this.editor.waterField,
      landmarks: this.landmarkIndex,
      villagers: [...this.villagerMap.values()],
      zones: this.protection.zones(),
      notes: this.notes,
      treeTarget: this.treeTarget,
    }).build();
  }

  /** Recent notable events, oldest first. */
  recentEvents(): readonly string[] {
    return [...this.notes];
  }

  // ---- Persistence --------------------------------------------------------------------------

  snapshot(): WorldSnapshot {
    const palette: string[] = [];
    const lookup = new Map<string, number>();
    const tiles = this.grid.groundArray().map((g) => {
      let i = lookup.get(g);
      if (i === undefined) {
        i = palette.length;
        palette.push(g);
        lookup.set(g, i);
      }
      return i;
    });
    const userTiles: number[] = [];
    this.grid.userTileArray().forEach((v, i) => {
      if (v === 1) userTiles.push(i);
    });
    return {
      format: SNAPSHOT_FORMAT,
      version: SNAPSHOT_VERSION,
      seed: this.seed,
      width: this.grid.width,
      height: this.grid.height,
      theme: this.theme,
      clock: { timeMs: this.clock.timeMs, dayLengthMs: this.clock.config.dayLengthMs, startHour: this.clock.config.startHour },
      rngState: this.rng.state,
      ids: this.ids.toJSON(),
      ground: { palette, tiles },
      elevation: [...this.grid.elevationArray()],
      mapVersion: this.grid.version,
      userTiles,
      features: this.grid.allFeatures().map((f) => ({ ...f })),
      zones: this.protection.zones().map((z) => ({ ...z, rect: { ...z.rect } })),
      villagers: [...this.villagerMap.values()].map((v) => v.toState()),
      start: this.start,
      treeTarget: this.treeTarget,
      nature: this.nature.state,
      autonomy: this.autonomy.state,
      notes: [...this.notes],
      lastPhase: this.lastPhase,
    };
  }

  // ---- Internals ----------------------------------------------------------------------------

  private configureAutonomy(options: { readonly enabled?: boolean; readonly intervalMs?: number } | undefined): void {
    if (options?.enabled !== undefined) this.autonomy.setEnabled(options.enabled);
    if (options?.intervalMs !== undefined) this.autonomy.setIntervalMs(options.intervalMs);
  }

  private note(line: string): void {
    this.notes.push(line);
    if (this.notes.length > MAX_NOTES) this.notes.splice(0, this.notes.length - MAX_NOTES);
  }

  private activityOf(v: Villager): string {
    if (v.held) return 'held by the user';
    if (v.task === null) return v.busy !== null ? `working for the user (${v.busy.reason})` : 'idle';
    return v.task.phase === 'walking' ? `going to ${v.task.actionId}` : v.task.actionId;
  }

  private freeSpotNear(p: Point): Point {
    for (let r = 0; r < Math.max(this.grid.width, this.grid.height); r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const q = { x: p.x + dx, y: p.y + dy };
          if (this.sim.walk.isWalkable(q.x, q.y) && this.grid.waterAt(q.x, q.y) === 0) return q;
        }
      }
    }
    throw new Error(`No free tile to put a villager near ${formatPoint(p)}.`);
  }
}

/** The largest n among ids shaped `${prefix}${n}`, so new ids never collide with hand-made ones. */
function highestNumber(ids: readonly string[], prefix: string): number {
  let max = 0;
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue;
    const n = Number(id.slice(prefix.length));
    if (Number.isInteger(n)) max = Math.max(max, n);
  }
  return max;
}
