import { CART_LIMIT, cartAmount, gatherMaterial, parkCart, pickupPlan } from './cart.js';
import type { EventBus } from '../core/event-bus.js';
import { directionTowards, formatPoint, samePoint, type Point } from '../core/geometry.js';
import type { IdSource } from '../core/id-source.js';
import type { ActionCatalog } from '../actions/action-catalog.js';
import { actionCosts, lightTemporaryFire, MIN_FIRE_VISIT_MS, removeTemporaryFire, temporaryFireOwner } from '../actions/campfires.js';
import type { ActionDefinition } from '../actions/action-types.js';
import type { ApprovedIntent, IntentValidator } from '../actions/intent-validator.js';
import type { ActionContext, SimServices } from '../actions/sim-services.js';
import type { IntentSource, PlannedStep, SimEvent } from '../events.js';
import type { Movement, Task, Villager } from './villager.js';

import { walkStepMs } from './walk-timing.js';

export { STEP_MS } from './walk-timing.js';
/** A task that has had to re-plan this often gives up rather than dither forever. */
const MAX_REPLANS = 12;

export interface TaskRunnerDeps {
  readonly sim: SimServices;
  readonly catalog: ActionCatalog;
  readonly validator: IntentValidator;
  readonly bus: EventBus<SimEvent>;
  readonly ids: IdSource;
  /** Records notable one-line happenings for the digest. */
  readonly note: (line: string) => void;
  /** Called once a villager has finished an action, free again, so the world may start what should follow it. */
  readonly afterFinished?: (villager: Villager, action: ActionDefinition, task: Task) => void;
}

/**
 * Carries out tasks: walk to the target, perform for the action's duration, apply the effects.
 * Targets are re-checked on arrival and before effects apply, since the world may have changed
 * during the walk (the tree was felled by someone else, the water moved).
 */
export class TaskRunner {
  private readonly deps: TaskRunnerDeps;

  constructor(deps: TaskRunnerDeps) {
    this.deps = deps;
  }

  /** Starts an approved intent, replacing whatever the villager was doing. */
  start(approved: ApprovedIntent, source: IntentSource): string {
    const { villager, action, candidate, path, partner, via, stand } = approved;
    const now = this.deps.sim.clock.timeMs;
    if (villager.task !== null) this.end(villager, 'cancelled', `replaced by ${action.id} from ${source}`);
    const intentId = this.deps.ids.next('i');
    villager.task = {
      intentId,
      actionId: action.id,
      source,
      target: candidate.target,
      phase: 'walking',
      goals: candidate.goals,
      performEndsAtMs: null,
      linkedVillagerId: null,
      replans: 0,
      ...(via !== null ? { via: { ...via } } : {}),
      ...(stand !== null ? { stand: { ...stand } } : {}),
    };
    if (partner !== null && action.partnerAction !== undefined) {
      if (partner.task !== null) this.end(partner, 'cancelled', `${villager.name} wants to ${action.id}`);
      this.stopWalking(partner, now);
      partner.task = {
        intentId: this.deps.ids.next('i'),
        actionId: action.partnerAction,
        source,
        target: { kind: 'villager', focus: villager.position, featureId: null, landmarkId: null, villagerId: villager.id },
        phase: 'performing',
        goals: [],
        performEndsAtMs: now + this.deps.catalog.require(action.partnerAction).durationMs,
        linkedVillagerId: villager.id,
        replans: 0,
      };
      villager.task.linkedVillagerId = partner.id;
      partner.facing = directionTowards(partner.position, villager.position);
    }
    this.stopWalking(villager, now);
    const pickup = villager.cart === undefined && gatherMaterial(action.id) !== undefined
      ? pickupPlan(this.deps.sim, this.deps.validator.resolver, villager) : undefined;
    if (pickup !== undefined) villager.task.cartPickup = pickup.cart.id;
    const firstPath = pickup?.path ?? path;
    if (firstPath.length > 0) {
      if (firstPath.every(({ x, y }) => this.deps.sim.walk.isWalkable(x, y))) this.walk(villager, firstPath, now);
      else this.replan(villager, now);
    }
    return intentId;
  }

  /** Advances one villager to `now`: steps taken, arrivals, actions started and finished. */
  update(villager: Villager, now: number): void {
    this.advanceMovement(villager, now);
    const task = villager.task;
    if (task === null) {
      parkCart(this.deps.sim, villager);
      return;
    }
    if (task.phase === 'walking' && villager.movement === null) this.arrive(villager, task, now);
    else if (task.phase === 'performing') {
      if (task.actionId === 'campfire' && task.target.featureId !== null &&
        (task.stand === undefined || !samePoint(task.stand, villager.position) || !this.deps.sim.grid.featureById(task.target.featureId))) {
        this.end(villager, 'failed', 'the villager is no longer beside the campfire');
      } else if (task.performEndsAtMs !== null && now >= task.performEndsAtMs) this.complete(villager, task, now);
    }
  }

  /** Ends the villager's task without its effects. Its partner's linked task ends too. */
  end(villager: Villager, outcome: 'failed' | 'cancelled', reason: string): void {
    const task = villager.task;
    if (task === null) return;
    villager.task = null;
    this.closeCampfire(task);
    parkCart(this.deps.sim, villager);
    if (task.target.animalId !== undefined && task.target.animalId !== null) this.deps.sim.animals.untend(task.target.animalId);
    this.stopWalking(villager, this.deps.sim.clock.timeMs);
    this.deps.bus.emit({ type: 'taskEnded', timeMs: this.deps.sim.clock.timeMs, villagerId: villager.id, actionId: task.actionId, outcome, reason });
    this.releaseLinked(task, villager.id, `${villager.name} stopped`);
  }

  private releaseLinked(task: Task, ownerId: string, reason: string): void {
    if (task.linkedVillagerId === null) return;
    const other = this.deps.sim.villagers.get(task.linkedVillagerId);
    if (other?.task !== null && other?.task !== undefined && other.task.linkedVillagerId === ownerId) {
      // Clear the back-link first so ending the partner does not recurse into us.
      other.task.linkedVillagerId = null;
      this.end(other, 'cancelled', reason);
    }
  }

  private walk(villager: Villager, path: Point[], now: number): void {
    const stepDurations = path.map((to, index) => walkStepMs(this.deps.sim, villager, path[index - 1] ?? villager.position, to));
    const movement: Movement = { path, index: 0, stepStartMs: now, stepDurations, planVersion: this.deps.sim.grid.version };
    villager.movement = movement;
    const steps: PlannedStep[] = [];
    let t = now;
    path.forEach((p, i) => {
      t += stepDurations[i] as number;
      steps.push({ x: p.x, y: p.y, atMs: t });
    });
    this.deps.bus.emit({ type: 'movementPlanned', timeMs: now, villagerId: villager.id, from: villager.position, steps });
  }

  private stopWalking(villager: Villager, now: number): void {
    if (villager.movement === null) return;
    villager.movement = null;
    this.deps.bus.emit({ type: 'movementStopped', timeMs: now, villagerId: villager.id, at: villager.position });
  }

  private advanceMovement(villager: Villager, now: number): void {
    for (let m = villager.movement; m !== null; m = villager.movement) {
      const duration = m.stepDurations[m.index] as number;
      const arriveAt = m.stepStartMs + duration;
      if (now < arriveAt) return;
      const p = m.path[m.index] as Point;
      if (this.deps.sim.grid.version !== m.planVersion) {
        const feature = this.deps.sim.grid.featureAt(p.x, p.y);
        if (feature?.kind === 'campfire' || (feature && this.deps.sim.kinds.features.get(feature.kind)?.tags.includes('seat'))) {
          this.stopWalking(villager, now);
          this.replan(villager, now);
          return;
        }
      }
      villager.facing = directionTowards(villager.position, p);
      if (villager.cart !== undefined) {
        villager.cart.x = villager.x;
        villager.cart.y = villager.y;
      }
      villager.x = p.x;
      villager.y = p.y;
      m.index++;
      m.stepStartMs = arriveAt;
      if (m.index >= m.path.length) {
        villager.movement = null;
        this.deps.bus.emit({ type: 'movementStopped', timeMs: arriveAt, villagerId: villager.id, at: p });
        return;
      }
      // The map changed since this path was planned: if anything ahead is now blocked, re-plan
      // from this tile, starting exactly when the villager reached it.
      if (this.deps.sim.grid.version !== m.planVersion) {
        if (m.path.slice(m.index).every((q) => this.deps.sim.walk.isWalkable(q.x, q.y))) m.planVersion = this.deps.sim.grid.version;
        else this.replan(villager, arriveAt);
      }
    }
  }

  private replan(villager: Villager, at: number): void {
    const task = villager.task;
    villager.movement = null;
    if (task === null) return;
    const action = this.deps.catalog.require(task.actionId);
    const invalid = this.deps.validator.resolver.stillValid(action, task.target);
    if (invalid !== null) return this.end(villager, 'failed', invalid);
    if (++task.replans > MAX_REPLANS) return this.end(villager, 'failed', `${villager.name} kept finding the way blocked`);
    if (task.cartPickup !== undefined) {
      const cart = this.deps.sim.grid.featureById(task.cartPickup);
      const path = cart === undefined ? null : this.deps.sim.pathfinder.findPath(
        villager.position, this.deps.validator.resolver.featureGoals(cart, 'adjacent'),
      );
      if (path !== null) {
        if (path.length > 0) this.walk(villager, path, at);
        return;
      }
      delete task.cartPickup;
    }
    // Still on the way to a storehouse: re-plan to that, or drop the errand if it is gone.
    const store = task.via === undefined ? undefined : this.deps.sim.grid.featureById(task.via.featureId);
    if (task.via !== undefined && store === undefined) delete task.via;
    if (store !== undefined) {
      const toStore = this.deps.sim.pathfinder.findPath(villager.position, this.deps.validator.resolver.featureGoals(store, 'adjacent'));
      if (toStore === null) delete task.via;
      else {
        if (toStore.length > 0) this.walk(villager, toStore, at);
        return;
      }
    }
    const reservedApproach = action.id === 'campfire' || action.exclusive === 'seat';
    const goals = this.deps.validator.resolver.goalsFor(action, task.target, villager.position);
    task.goals = reservedApproach ? this.deps.validator.freeStands(villager, action, goals) : goals;
    const resolver = this.deps.validator.resolver;
    if (task.goals.length === 0 && (action.target.stand !== 'here' || !resolver.placeFits(action, villager.position, task.target))) {
      return this.end(villager, 'failed', `there is nowhere left to stand by the target`);
    }
    if (task.goals.length === 0) return;
    const path = this.deps.validator.approach(villager, action, task.target, task.goals);
    if (path === null) return this.end(villager, 'failed', `${villager.name} can no longer reach the target`);
    if (reservedApproach) task.stand = path[path.length - 1] ?? villager.position;
    if (path.length > 0) this.walk(villager, path, at);
  }

  private arrive(villager: Villager, task: Task, now: number): void {
    const action = this.deps.catalog.require(task.actionId);
    const invalid = this.deps.validator.resolver.stillValid(action, task.target);
    if (invalid !== null) return this.end(villager, 'failed', invalid);
    if (task.cartPickup !== undefined) {
      const { sim, validator } = this.deps;
      const cart = sim.grid.featureById(task.cartPickup);
      if (cart?.kind === 'cart') {
        if (!validator.resolver.featureGoals(cart, 'adjacent').some((goal) => samePoint(goal, villager.position))) {
          return this.replan(villager, now);
        }
        sim.editor.changeFeature(cart, null, task.source);
        cart.x = Math.max(cart.x, Math.min(villager.x, cart.x + cart.w - 1));
        villager.cart = cart;
      }
      delete task.cartPickup;
      if (villager.cart !== undefined && cartAmount(villager.cart) >= CART_LIMIT) {
        villager.task = null;
        this.deps.afterFinished?.(villager, action, task);
        return;
      }
      return this.replan(villager, now);
    }
    // At the storehouse: take what the site lacks, then carry on to the site as if just starting out.
    if (task.via !== undefined) {
      const store = this.deps.sim.grid.featureById(task.via.featureId);
      const site = task.target.featureId === null ? undefined : this.deps.sim.grid.featureById(task.target.featureId);
      const beside = store !== undefined && villager.x >= store.x - 1 && villager.x <= store.x + store.w && villager.y >= store.y - 1 && villager.y <= store.y + store.h;
      // Moved off its path (flooding, a dropped feature): walk to the storehouse again.
      if (store !== undefined && !beside) return this.replan(villager, now);
      delete task.via;
      if (store !== undefined && site !== undefined) this.deps.sim.construction.collect(store, villager, site);
    }
    // The target may have moved (a chat partner, an animal, a dragged feature) or the villager been
    // moved off its path (flooding): it acts only from a tile that fits the action, so walk on if
    // it is not standing on one.
    const resolver = this.deps.validator.resolver;
    if (!resolver.placeFits(action, villager.position, task.target) ||
      ((action.id === 'campfire' || action.exclusive === 'seat') && task.stand !== undefined && !samePoint(villager.position, task.stand))) {
      task.goals = resolver.goalsFor(action, task.target, villager.position);
      if (task.goals.length === 0) return this.end(villager, 'failed', 'there is nowhere left to stand by the target');
      return this.replan(villager, now);
    }
    if (task.target.animalId !== undefined && task.target.animalId !== null) {
      const animal = this.deps.sim.animals.get(task.target.animalId);
      if (animal === undefined || (animal.state !== 'idle' && animal.state !== 'grazing')) return this.end(villager, 'failed', 'the animal wandered off');
    }
    const ctx = this.context(villager, action, task);
    const unmet = this.deps.validator.checkRequirements(ctx);
    if (unmet !== null) return this.end(villager, 'failed', unmet.reason);
    if (task.target.temporaryFire && task.target.featureId === null) {
      const fire = lightTemporaryFire(ctx);
      if (typeof fire === 'string') return this.end(villager, 'failed', fire);
      for (const [item, amount] of Object.entries(actionCosts(ctx))) villager.adjust(item, -amount, Infinity);
      task.target = { ...task.target, featureId: fire.id };
    }
    // How long: the target's own work time (a quarry load), or a seeded draw for a pastime of 30 to 60 s.
    const worked = task.target.featureId === null ? undefined : this.deps.sim.grid.featureById(task.target.featureId);
    let duration = (worked === undefined ? undefined : this.deps.sim.kinds.features.get(worked.kind)?.harvest?.workMs) ?? action.durationMs;
    if (action.id === 'campfire' && !task.target.temporaryFire) {
      const expires = temporaryFireOwner(this.deps.sim, task.target.featureId)?.task?.performEndsAtMs;
      if (expires != null) {
        duration = Math.min(duration, expires - now);
        if (duration < MIN_FIRE_VISIT_MS) return this.end(villager, 'failed', 'the temporary fire will go out too soon');
      }
    }
    if (action.durationMaxMs !== undefined) duration = this.deps.sim.rng.int(action.durationMs / 1000, action.durationMaxMs / 1000 + 1) * 1000;
    task.phase = 'performing';
    task.performStartedAtMs = now;
    task.performEndsAtMs = now + duration;
    if (action.exclusive === 'stand' || action.exclusive === 'seat') task.stand = villager.position;
    if (task.target.animalId !== undefined && task.target.animalId !== null) this.deps.sim.animals.tend(task.target.animalId, task.performEndsAtMs);
    const focus = this.focusOf(task);
    const face = resolver.facingFor(action, villager.position, task.target);
    if (face !== null) villager.facing = face;
    if (task.linkedVillagerId !== null) {
      const partner = this.deps.sim.villagers.get(task.linkedVillagerId);
      if (partner !== undefined) {
        partner.facing = directionTowards(partner.position, villager.position);
        if (partner.task !== null) partner.task.performEndsAtMs = task.performEndsAtMs;
      }
    }
    this.deps.bus.emit({
      type: 'actionStarted',
      timeMs: now,
      villagerId: villager.id,
      actionId: action.id,
      animation: action.animation,
      durationMs: duration,
      facing: villager.facing,
      target: focus,
      ...(task.target.seat !== undefined ? { seat: task.target.seat } : {}),
    });
  }

  private complete(villager: Villager, task: Task, now: number): void {
    const action = this.deps.catalog.require(task.actionId);
    if (action.internal === true) {
      // The listening half of a chat finishes when the talker does; on its own it just times out.
      villager.task = null;
      return;
    }
    const invalid = this.deps.validator.resolver.stillValid(action, task.target);
    if (invalid !== null) return this.end(villager, 'failed', invalid);
    const ctx = this.context(villager, action, task);
    const costs = Object.entries(actionCosts(ctx));
    for (const [item, amount] of costs) {
      if (villager.count(item) < amount) return this.end(villager, 'failed', `${villager.name} no longer has ${amount} ${item}`);
    }
    const label = this.describeTarget(task);
    for (const [item, amount] of costs) villager.adjust(item, -amount, Infinity);
    const notes: string[] = [];
    for (const effect of action.effects) {
      const note = this.deps.catalog.rules.effects.require(effect.op).apply(ctx, effect.params ?? {});
      if (note !== null) notes.push(note);
    }
    const costNote = costs.map(([item, amount]) => `-${amount} ${item}`);
    const all = [...notes, ...costNote];
    const summary = `${villager.name} ${action.doneText.replace('{target}', label)}${all.length > 0 ? ` (${all.join(', ')})` : ''}`;
    villager.task = null;
    this.closeCampfire(task, now);
    this.deps.bus.emit({ type: 'actionFinished', timeMs: now, villagerId: villager.id, actionId: action.id, source: task.source, summary });
    if (action.notable) this.deps.note(summary);
    if (task.linkedVillagerId !== null) {
      const partner = this.deps.sim.villagers.get(task.linkedVillagerId);
      const partnerTask = partner?.task;
      if (partner !== undefined && partnerTask !== null && partnerTask !== undefined && partnerTask.linkedVillagerId === villager.id) {
        partner.task = null;
        this.deps.bus.emit({ type: 'actionFinished', timeMs: now, villagerId: partner.id, actionId: partnerTask.actionId, source: partnerTask.source, summary: `${partner.name} listened to ${villager.name}` });
      }
    }
    this.deps.afterFinished?.(villager, action, task);
  }

  private closeCampfire(ownerTask: Task, finishedAt?: number): void {
    if (!ownerTask.target.temporaryFire || ownerTask.target.featureId === null) return;
    for (const guest of this.deps.sim.villagers.values()) {
      const task = guest.task;
      if (task?.actionId !== 'campfire' || task.target.featureId !== ownerTask.target.featureId) continue;
      if (finishedAt !== undefined && task.phase === 'performing') this.complete(guest, task, finishedAt);
      else this.end(guest, 'failed', 'the temporary campfire went out');
    }
    removeTemporaryFire(this.deps.sim, ownerTask.target, ownerTask.source);
  }

  private context(villager: Villager, action: ActionDefinition, task: Task): ActionContext {
    return { sim: this.deps.sim, villager, action, target: task.target, source: task.source };
  }

  private focusOf(task: Task): Point | null {
    if (task.target.villagerId !== null) return this.deps.sim.villagers.get(task.target.villagerId)?.position ?? null;
    if (task.target.animalId !== undefined && task.target.animalId !== null) {
      const a = this.deps.sim.animals.get(task.target.animalId);
      return a === undefined ? task.target.focus : { x: a.x, y: a.y };
    }
    return task.target.focus;
  }

  private describeTarget(task: Task): string {
    const t = task.target;
    if (t.villagerId !== null) return this.deps.sim.villagers.get(t.villagerId)?.name ?? t.villagerId;
    if (t.featureId !== null) {
      const f = this.deps.sim.grid.featureById(t.featureId);
      const kind = f === undefined ? undefined : this.deps.sim.kinds.features.get(f.kind);
      if (f !== undefined) return `${kind?.label ?? f.kind} at ${formatPoint(f)}`;
    }
    if (t.focus !== null) return t.landmarkId !== null ? `${formatPoint(t.focus)} (${t.landmarkId})` : formatPoint(t.focus);
    return 'the spot';
  }
}
