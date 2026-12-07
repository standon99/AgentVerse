import type { EventBus } from '../core/event-bus.js';
import { chebyshev, directionTowards, type Point } from '../core/geometry.js';
import type { IdSource } from '../core/id-source.js';
import type { SeededRandom } from '../core/random.js';
import type { PlannedStep, SimEvent } from '../events.js';
import { Pathfinder } from '../villagers/pathfinder.js';
import type { Movement } from '../villagers/villager.js';
import type { KindRegistries } from '../world/kinds.js';
import type { SimClock } from '../world/sim-clock.js';
import type { TileGrid } from '../world/tile-grid.js';
import type { WeatherSystem } from '../world/weather.js';
import { Animal, ANIMAL_ANIMATIONS, type AnimalMode, type AnimalState, type AnimalView } from './animal.js';
import { AnimalWalkability } from './animal-walkability.js';
import { MAX_ANIMALS, type SpeciesDefinition } from './species.js';
import { foxStepAllowed, liveWild } from './wild-behaviour.js';

export interface AnimalDeps {
  readonly grid: TileGrid;
  readonly kinds: KindRegistries;
  readonly bus: EventBus<SimEvent>;
  readonly clock: SimClock;
  readonly rng: SeededRandom;
  readonly ids: IdSource;
  readonly weather: WeatherSystem;
}

/** An idle animal decides what to do every 4 to 12 simulated seconds. */
const MIN_IDLE_MS = 4000;
const MAX_IDLE_MS = 12_000;
/** A decision is a graze this often, else a walk. */
const GRAZE_CHANCE = 0.4;
const MIN_GRAZE_MS = 2000;
const MAX_GRAZE_MS = 5000;
/** Random tiles tried when looking for somewhere to walk. */
const DESTINATION_TRIES = 6;
/** A swimmer is this many times as likely to pick a water tile as a land tile. */
const WATER_PREFERENCE = 3;
/** How long an animal that cannot reach home waits before trying again. */
const HOME_RETRY_MS = 5000;

/**
 * The animals of the village: ambient life with no tasks and no needs. They share the villagers'
 * pathfinder and movement-plan format (under their own event types), but not their rules: walls,
 * fences and gates stop them, water stops all but swimmers, and they neither block villagers nor
 * are blocked by them. Everything random comes from the world's seeded generator.
 */
export class AnimalSystem {
  private readonly d: AnimalDeps;
  private readonly animals = new Map<string, Animal>();
  private readonly walkers = new Map<boolean | string, { readonly walk: AnimalWalkability; readonly finder: Pathfinder }>();
  /** When an animal that could not find a way home may look again. Not saved: it only saves work. */
  private readonly homeRetryAt = new Map<string, number>();
  /** Animals a villager is tending, until when: they stay exactly where they are. Not saved. */
  private readonly tendedUntil = new Map<string, number>();

  constructor(deps: AnimalDeps, states: readonly AnimalState[] = []) {
    this.d = deps;
    for (const swims of [false, true]) {
      const walk = new AnimalWalkability(deps.grid, deps.kinds, swims);
      this.walkers.set(swims, { walk, finder: new Pathfinder(walk) });
    }
    for (const s of states) this.animals.set(s.id, new Animal(s));
  }

  // ---- Reading ------------------------------------------------------------------------------

  get count(): number {
    return this.animals.size;
  }

  /** Whether there is livestock or a pet, even while it is walking. */
  hasDomesticAnimals(): boolean {
    for (const animal of this.animals.values()) if (!this.species(animal.species)?.wild) return true;
    return false;
  }

  list(): AnimalView[] {
    return [...this.animals.values()].map((a) => a.view(this.d.clock.timeMs));
  }

  get(id: string): AnimalView | undefined {
    return this.animals.get(id)?.view(this.d.clock.timeMs);
  }

  /** Animals per species, in the order the species were first seen. */
  countsBySpecies(): Map<string, number> {
    const out = new Map<string, number>();
    for (const a of this.animals.values()) out.set(a.species, (out.get(a.species) ?? 0) + 1);
    return out;
  }

  /** Animals that stand still or graze, and are not in the user's hand: the ones a villager may tend. */
  tendable(): AnimalView[] {
    return this.list().filter((a) => !this.species(a.species)?.wild && !a.held && (a.state === 'idle' || a.state === 'grazing'));
  }

  /** A villager starts tending the animal: it stays put until `untilMs`. */
  tend(id: string, untilMs: number): void {
    const animal = this.animals.get(id);
    if (animal && !this.species(animal.species)?.wild) this.tendedUntil.set(id, untilMs);
  }

  untend(id: string): void {
    this.tendedUntil.delete(id);
  }

  states(): AnimalState[] {
    return [...this.animals.values()].map((a) => a.toState());
  }

  species(id: string): SpeciesDefinition | undefined {
    return this.d.kinds.species.get(id);
  }

  /** Whether an animal of the species may stand on the tile. */
  canStand(speciesId: string, x: number, y: number): boolean {
    return this.walkFor(speciesId).isStandable(x, y);
  }

  /** Why an animal of the species may not stand on the tile, or null. */
  whyNotStand(speciesId: string, x: number, y: number): string | null {
    return this.walkFor(speciesId).whyNot(x, y);
  }

  /**
   * The tile to move an animal to when its own is no longer fit: searching outwards ring by ring
   * in a fixed order, the same rule as for villagers.
   */
  nearestStandable(speciesId: string, p: Point): Point | null {
    const limit = Math.max(this.d.grid.width, this.d.grid.height);
    for (let r = 1; r < limit; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (this.canStand(speciesId, p.x + dx, p.y + dy)) return { x: p.x + dx, y: p.y + dy };
        }
      }
    }
    return null;
  }

  // ---- Adding and removing ------------------------------------------------------------------

  /** Adds an animal on a checked tile, with an optional first step for a wild arrival. */
  add(speciesId: string, at: Point, entry?: Point): AnimalView {
    const species = this.d.kinds.species.require(speciesId);
    if (this.animals.size >= MAX_ANIMALS) throw new Error(`The world already holds ${MAX_ANIMALS} animals.`);
    const now = this.d.clock.timeMs;
    const id = this.d.ids.next('a');
    const animal = new Animal({
      id,
      species: speciesId,
      home: at,
      x: at.x,
      y: at.y,
      facing: 's',
      state: 'idle',
      movement: null,
      nextAtMs: now + this.idleDelay(species.wild ? id : undefined, now),
    });
    this.animals.set(animal.id, animal);
    this.d.bus.emit({ type: 'animalAdded', timeMs: now, animalId: animal.id, species: speciesId, at: animal.position, home: animal.home });
    if (entry) this.startWalk(animal, [entry], now);
    return animal.view(now);
  }

  remove(id: string): boolean {
    if (!this.animals.delete(id)) return false;
    this.homeRetryAt.delete(id);
    this.tendedUntil.delete(id);
    this.d.bus.emit({ type: 'animalRemoved', timeMs: this.d.clock.timeMs, animalId: id });
    return true;
  }

  // ---- The user's hand ----------------------------------------------------------------------

  /** Picks an animal up: it stops where it is and does nothing until released. */
  hold(id: string): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
    const a = this.animals.get(id);
    if (a === undefined) return { ok: false, reason: `there is no animal "${id}"` };
    if (a.held) return { ok: true };
    a.movement = null;
    this.setMode(a, 'idle', this.d.clock.timeMs);
    a.held = true;
    this.d.bus.emit({ type: 'animalHeld', timeMs: this.d.clock.timeMs, animalId: id, held: true, at: a.position });
    return { ok: true };
  }

  /** Puts a held animal down on a tile it may stand on. The tile becomes its home. */
  place(id: string, x: number, y: number): { readonly ok: true; readonly at: Point } | { readonly ok: false; readonly reason: string } {
    const a = this.animals.get(id);
    if (a === undefined) return { ok: false, reason: `there is no animal "${id}"` };
    if (!a.held) return { ok: false, reason: `the ${a.species} has to be picked up first` };
    if (!Number.isInteger(x) || !Number.isInteger(y)) return { ok: false, reason: `tile ${x},${y} is not a whole tile` };
    const why = this.whyNotStand(a.species, x, y);
    if (why !== null) return { ok: false, reason: `the ${a.species} cannot stand there: ${why}` };
    const from = a.position;
    a.x = x;
    a.y = y;
    a.home = { x, y };
    a.movement = null;
    this.d.bus.emit({ type: 'animalPlaced', timeMs: this.d.clock.timeMs, animalId: id, from, at: { x, y } });
    return { ok: true, at: { x, y } };
  }

  /** Lets go: the animal carries on from where it was put down. */
  release(id: string): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
    const a = this.animals.get(id);
    if (a === undefined) return { ok: false, reason: `there is no animal "${id}"` };
    if (!a.held) return { ok: true };
    a.held = false;
    a.nextAtMs = this.d.clock.timeMs + this.animalIdleDelay(a, this.d.clock.timeMs);
    this.d.bus.emit({ type: 'animalHeld', timeMs: this.d.clock.timeMs, animalId: id, held: false, at: a.position });
    return { ok: true };
  }

  // ---- Life ---------------------------------------------------------------------------------

  update(now: number, villagers: ReadonlyMap<string, Point>): void {
    // Storms and nights send everyone home, and keep them there.
    const sheltering = this.d.weather.effects.seekShelter || this.d.clock.isNight;
    for (const a of this.animals.values()) {
      if (a.held) continue;
      if ((this.tendedUntil.get(a.id) ?? 0) > now && a.movement === null) continue;
      if (this.species(a.species)?.wild) {
        this.advance(a, now, a.species === 'fox' ? (point) => foxStepAllowed(a, point, villagers) : undefined);
        liveWild(a, now, this.d, villagers, this.foxes(), this.walkFor(a.species), {
          move: (path, speed) => this.startWalk(a, path, now, speed),
          stop: () => this.stopWalk(a, now),
          mode: (mode) => this.setMode(a, mode, now),
          idleDelay: () => this.animalIdleDelay(a, now),
          findPath: (goal) => this.finderFor(a.species).findPath(a.position, [goal]),
        });
        continue;
      }
      this.advance(a, now);
      // A walk in progress finishes first; nobody is turned round in mid-step.
      if (a.movement !== null) continue;
      if (sheltering) this.goHome(a, now);
      else this.live(a, now);
    }
  }

  /**
   * Water rose, a building went up or a feature was dropped where an animal stood: moves it to
   * the nearest tile it can stand on. A home that can no longer be stood on moves the same way.
   */
  displaceStranded(): void {
    const now = this.d.clock.timeMs;
    for (const a of this.animals.values()) {
      if (!this.canStand(a.species, a.home.x, a.home.y)) {
        const home = this.nearestStandable(a.species, a.home);
        if (home !== null) a.home = home;
      }
      if (a.held || this.canStand(a.species, a.x, a.y)) continue;
      const to = this.nearestStandable(a.species, a.position);
      if (to === null) continue;
      const from = a.position;
      a.movement = null;
      a.x = to.x;
      a.y = to.y;
      this.setMode(a, 'idle', now);
      a.nextAtMs = now + this.animalIdleDelay(a, now);
      const reason = this.d.grid.waterAt(from.x, from.y) > 0 ? 'the water rose' : 'something now stands there';
      this.d.bus.emit({ type: 'animalDisplaced', timeMs: now, animalId: a.id, from, to, reason });
    }
  }

  private stopWalk(a: Animal, now: number): void {
    a.movement = null;
    a.nextAtMs = now;
    this.setMode(a, 'idle', now);
    if (this.species(a.species)?.wild) {
      this.d.bus.emit({ type: 'animalMovementPlanned', timeMs: now, animalId: a.id, from: a.position, steps: [] });
    }
  }

  private *foxes(): Iterable<Animal> {
    for (const animal of this.animals.values()) if (animal.species === 'fox' && !animal.held) yield animal;
  }

  private live(a: Animal, now: number): void {
    if (a.state === 'grazing') {
      if (now < a.nextAtMs) return;
      this.setMode(a, 'idle', now);
      a.nextAtMs = now + this.idleDelay();
      return;
    }
    if (now < a.nextAtMs) return;
    if (this.d.rng.chance(GRAZE_CHANCE)) {
      this.setMode(a, 'grazing', now);
      a.nextAtMs = now + this.d.rng.int(MIN_GRAZE_MS, MAX_GRAZE_MS + 1);
      return;
    }
    const path = this.pickWalk(a);
    if (path === null) a.nextAtMs = now + this.idleDelay();
    else this.startWalk(a, path, now);
  }

  private goHome(a: Animal, now: number): void {
    if (a.state === 'grazing') this.setMode(a, 'idle', now);
    if (a.x === a.home.x && a.y === a.home.y) return;
    if (now < (this.homeRetryAt.get(a.id) ?? 0)) return;
    const path = this.finderFor(a.species).findPath(a.position, [a.home]);
    const roam = this.d.kinds.species.require(a.species).roam;
    const leavesRange = chebyshev(a.position, a.home) <= roam && path?.some((step) => chebyshev(step, a.home) > roam);
    if (path === null || path.length === 0 || leavesRange) {
      this.homeRetryAt.set(a.id, now + HOME_RETRY_MS);
      return;
    }
    this.startWalk(a, path, now);
  }

  /** A random reachable tile within the species' roaming distance of home, as a path; null if none this time. */
  private pickWalk(a: Animal): Point[] | null {
    const species = this.d.kinds.species.require(a.species);
    const walk = this.walkFor(a.species);
    const tries: Point[] = [];
    for (let i = 0; i < DESTINATION_TRIES; i++) {
      const p = { x: a.home.x + this.d.rng.int(-species.roam, species.roam + 1), y: a.home.y + this.d.rng.int(-species.roam, species.roam + 1) };
      if ((p.x === a.x && p.y === a.y) || !walk.isStandable(p.x, p.y)) continue;
      tries.push(p);
    }
    const wet = (p: Point): boolean => this.d.grid.waterAt(p.x, p.y) > 0;
    const first = this.d.rng.weighted(tries, (p) => (species.swims && wet(p) ? WATER_PREFERENCE : 1));
    if (first === undefined) return null;
    for (const goal of [first, ...tries.filter((p) => p !== first)]) {
      const path = this.finderFor(a.species).findPath(a.position, [goal]);
      // Never wander beyond the roaming distance on the way either: a detour round a wall that leaves it is no stroll.
      if (path !== null && path.length > 0 && path.every((q) => chebyshev(q, a.home) <= species.roam)) return path;
    }
    return null;
  }

  private startWalk(a: Animal, path: Point[], now: number, speed = 1): void {
    const species = this.d.kinds.species.require(a.species);
    const walk = this.walkFor(a.species);
    const msPerStep = 1000 / (species.tilesPerSecond * speed);
    const stepDurations: number[] = [];
    let prev = a.position;
    for (const p of path) {
      const cost = walk.costAt(p.x, p.y);
      const diagonal = p.x !== prev.x && p.y !== prev.y;
      stepDurations.push(Math.max(1, Math.round(msPerStep * (Number.isFinite(cost) ? cost : 1) * (diagonal ? Math.SQRT2 : 1))));
      prev = p;
    }
    const movement: Movement = { path, index: 0, stepStartMs: now, stepDurations, planVersion: this.d.grid.version };
    a.movement = movement;
    const steps: PlannedStep[] = [];
    let t = now;
    path.forEach((p, i) => {
      t += stepDurations[i] as number;
      steps.push({ x: p.x, y: p.y, atMs: t });
    });
    this.d.bus.emit({ type: 'animalMovementPlanned', timeMs: now, animalId: a.id, from: a.position, steps });
    this.setMode(a, 'walking', now);
  }

  private advance(a: Animal, now: number, safe?: (point: Point) => boolean): void {
    for (let m = a.movement; m !== null; m = a.movement) {
      const arriveAt = m.stepStartMs + (m.stepDurations[m.index] as number);
      if (now < arriveAt) return;
      const p = m.path[m.index] as Point;
      // Something was built (or the water rose) on the next tile since the walk was planned: stop where we are.
      if (safe && !safe(p)) {
        this.stopWalk(a, now);
        return;
      }
      if (!this.canStand(a.species, p.x, p.y)) {
        this.stopWalk(a, arriveAt);
        a.nextAtMs = arriveAt + MIN_IDLE_MS / 4;
        return;
      }
      a.facing = directionTowards(a.position, p);
      a.x = p.x;
      a.y = p.y;
      m.index++;
      m.stepStartMs = arriveAt;
      if (m.index >= m.path.length) {
        a.movement = null;
        this.setMode(a, 'idle', arriveAt);
        a.nextAtMs = arriveAt + this.animalIdleDelay(a, arriveAt);
        return;
      }
      // The map changed since the walk was planned: if anything ahead is now blocked, stop here.
      if (this.d.grid.version !== m.planVersion) {
        const walk = this.walkFor(a.species);
        if (m.path.slice(m.index).every((q) => walk.isStandable(q.x, q.y))) m.planVersion = this.d.grid.version;
        else {
          this.stopWalk(a, arriveAt);
          a.nextAtMs = arriveAt + MIN_IDLE_MS / 4;
          return;
        }
      }
    }
  }

  private setMode(a: Animal, mode: AnimalMode, atMs: number): void {
    if (a.state === mode) return;
    a.state = mode;
    this.d.bus.emit({ type: 'animalStateChanged', timeMs: atMs, animalId: a.id, state: mode, animation: ANIMAL_ANIMATIONS[mode], at: a.position, facing: a.facing });
  }

  private animalIdleDelay(animal: Animal, at: number): number {
    return this.idleDelay(this.species(animal.species)?.wild ? animal.id : undefined, at);
  }

  private idleDelay(wildId?: string, at = 0): number {
    const rng = wildId === undefined ? this.d.rng : this.d.rng.fork(`wildlife idle ${wildId} ${at}`);
    return rng.int(MIN_IDLE_MS, MAX_IDLE_MS + 1);
  }

  private walkFor(speciesId: string): AnimalWalkability {
    return this.walkerFor(speciesId).walk;
  }

  private finderFor(speciesId: string): Pathfinder {
    return this.walkerFor(speciesId).finder;
  }

  private walkerFor(speciesId: string): { readonly walk: AnimalWalkability; readonly finder: Pathfinder } {
    const species = this.d.kinds.species.require(speciesId);
    const key = species.wild ? speciesId : species.swims;
    const existing = this.walkers.get(key);
    if (existing) return existing;
    const walk = new AnimalWalkability(this.d.grid, this.d.kinds, species.swims, speciesId);
    const walker = { walk, finder: new Pathfinder(walk) };
    this.walkers.set(key, walker);
    return walker;
  }
}
