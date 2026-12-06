import type { EventBus } from '../core/event-bus.js';
import { directionTowards, formatPoint, samePoint, type Point } from '../core/geometry.js';
import type { IdSource } from '../core/id-source.js';
import type { ActionCatalog } from '../actions/action-catalog.js';
import type { ActionDefinition } from '../actions/action-types.js';
import type { ApprovedIntent, IntentValidator } from '../actions/intent-validator.js';
import type { ActionContext, SimServices } from '../actions/sim-services.js';
import type { IntentSource, PlannedStep, SimEvent } from '../events.js';
import type { Movement, Task, Villager } from './villager.js';

/** Simulated ms to walk one tile of cost 1 in a straight line. */
export const STEP_MS = 450;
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
    const { villager, action, candidate, path, partner } = approved;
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
    if (path.length > 0) this.walk(villager, path, now);
    return intentId;
  }

  /** Advances one villager to `now`: steps taken, arrivals, actions started and finished. */
  update(villager: Villager, now: number): void {
    this.advanceMovement(villager, now);
    const task = villager.task;
    if (task === null) return;
    if (task.phase === 'walking' && villager.movement === null) this.arrive(villager, task, now);
    else if (task.phase === 'performing' && task.performEndsAtMs !== null && now >= task.performEndsAtMs) this.complete(villager, task, now);
  }

  /** Ends the villager's task without its effects. Its partner's linked task ends too. */
  end(villager: Villager, outcome: 'failed' | 'cancelled', reason: string): void {
    const task = villager.task;
    if (task === null) return;
    villager.task = null;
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
    const walk = this.deps.sim.walk;
    const stepDurations: number[] = [];
    let prev = villager.position;
    for (const p of path) {
      const cost = walk.costAt(p.x, p.y);
      const diagonal = p.x !== prev.x && p.y !== prev.y;
      stepDurations.push(Math.round(STEP_MS * (Number.isFinite(cost) ? cost : 1) * (diagonal ? Math.SQRT2 : 1) * this.deps.sim.weather.effects.walkFactor));
      prev = p;
    }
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
      villager.facing = directionTowards(villager.position, p);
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
    task.goals = this.deps.validator.resolver.goalsFor(action, task.target);
    if (task.goals.length === 0 && action.target.stand !== 'here') return this.end(villager, 'failed', `there is nowhere left to stand by the target`);
    const path = this.deps.sim.pathfinder.findPath(villager.position, task.goals);
    if (path === null) return this.end(villager, 'failed', `${villager.name} can no longer reach the target`);
    if (path.length > 0) this.walk(villager, path, at);
  }

  private arrive(villager: Villager, task: Task, now: number): void {
    const action = this.deps.catalog.require(task.actionId);
    const invalid = this.deps.validator.resolver.stillValid(action, task.target);
    if (invalid !== null) return this.end(villager, 'failed', invalid);
    // The target may have moved (a chat partner, a dragged feature) or the villager been moved off
    // its path (flooding): walk on if it is not standing where it can act.
    if (action.target.stand !== 'here') {
      task.goals = this.deps.validator.resolver.goalsFor(action, task.target);
      if (task.goals.length > 0 && !task.goals.some((g) => samePoint(g, villager.position))) return this.replan(villager, now);
    }
    const ctx = this.context(villager, action, task);
    const unmet = this.deps.validator.checkRequirements(ctx);
    if (unmet !== null) return this.end(villager, 'failed', unmet.reason);
    task.phase = 'performing';
    task.performEndsAtMs = now + action.durationMs;
    const focus = this.focusOf(task);
    if (focus !== null && !samePoint(focus, villager.position)) villager.facing = directionTowards(villager.position, focus);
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
      durationMs: action.durationMs,
      facing: villager.facing,
      target: focus,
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
    for (const [item, amount] of Object.entries(action.costs)) {
      if (villager.count(item) < amount) return this.end(villager, 'failed', `${villager.name} no longer has ${amount} ${item}`);
    }
    const label = this.describeTarget(task);
    for (const [item, amount] of Object.entries(action.costs)) villager.adjust(item, -amount, Infinity);
    const notes: string[] = [];
    for (const effect of action.effects) {
      const note = this.deps.catalog.rules.effects.require(effect.op).apply(ctx, effect.params ?? {});
      if (note !== null) notes.push(note);
    }
    const costNote = Object.entries(action.costs).map(([item, amount]) => `-${amount} ${item}`);
    const all = [...notes, ...costNote];
    const summary = `${villager.name} ${action.doneText.replace('{target}', label)}${all.length > 0 ? ` (${all.join(', ')})` : ''}`;
    villager.task = null;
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
  }

  private context(villager: Villager, action: ActionDefinition, task: Task): ActionContext {
    return { sim: this.deps.sim, villager, action, target: task.target, source: task.source };
  }

  private focusOf(task: Task): Point | null {
    if (task.target.villagerId !== null) return this.deps.sim.villagers.get(task.target.villagerId)?.position ?? null;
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
