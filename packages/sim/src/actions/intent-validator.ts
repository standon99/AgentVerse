import { gatherMaterial, pickupPlan } from '../villagers/cart.js';
import { samePoint, type Point } from '../core/geometry.js';
import type { IntentSource, RejectionCode } from '../events.js';
import type { Villager } from '../villagers/villager.js';
import { walkStepMs } from '../villagers/walk-timing.js';
import type { ActionCatalog } from './action-catalog.js';
import type { ActionDefinition, ConditionSpec, Intent } from './action-types.js';
import type { ActionContext, SimServices } from './sim-services.js';
import { actionCosts, MIN_FIRE_VISIT_MS, temporaryFireOwner } from './campfires.js';
import { firstFreeSeat } from './seating.js';
import { TargetResolver, type TargetCandidate } from './target-resolver.js';

/** An intent that passed every check, with the concrete target and path chosen. */
export interface ApprovedIntent {
  readonly villager: Villager;
  readonly action: ActionDefinition;
  readonly candidate: TargetCandidate;
  readonly path: Point[];
  /** The chat partner, for two-villager actions. */
  readonly partner: Villager | null;
  /** A storehouse to visit first (the path leads there); the walk on to the target is planned on arrival. */
  readonly via: { readonly featureId: string } | null;
  /** The tile it will perform from, for actions only one villager may do from a given tile. */
  readonly stand: Point | null;
}

export type Verdict =
  | { readonly ok: true; readonly approved: ApprovedIntent }
  | { readonly ok: false; readonly code: RejectionCode; readonly reason: string };

const RANK: Readonly<Record<IntentSource, number>> = { autonomy: 0, director: 1, user: 2 };

/**
 * Whether `incoming` may replace a task given by `current`. The user may always; otherwise only a
 * higher source may interrupt, so the director can redirect a wandering villager but autonomy
 * never overrides the director.
 */
export function mayReplace(incoming: IntentSource, current: IntentSource): boolean {
  return incoming === 'user' || RANK[incoming] > RANK[current];
}

/** Checks every intent against the live world before anything happens. */
export class IntentValidator {
  private readonly sim: SimServices;
  private readonly catalog: ActionCatalog;
  readonly resolver: TargetResolver;

  constructor(sim: SimServices, catalog: ActionCatalog) {
    this.sim = sim;
    this.catalog = catalog;
    this.resolver = new TargetResolver(sim, catalog.rules);
  }

  validate(intent: Intent): Verdict {
    const action = this.catalog.get(intent.actionId);
    if (action === undefined || action.internal === true) {
      return reject('unknown_action', `there is no action "${intent.actionId}"; choose one of: ${this.catalog.public().map((a) => a.id).join(', ')}`);
    }
    const villager = this.sim.villagers.get(intent.villagerId);
    if (villager === undefined) return reject('unknown_villager', `there is no villager "${intent.villagerId}"`);
    const lock = this.lockReason(villager, intent.source);
    if (lock !== null) return lock;

    if (action.id === 'campfire' && !this.sim.weather.effects.firesAllowed) {
      return reject('precondition', `the ${this.sim.weather.kind} would put the fire out`);
    }
    const resolution = this.resolver.resolve(villager, action, intent.target ?? { type: 'none' });
    if (!resolution.ok) return resolution;

    let partner: Villager | null = null;
    let firstFailure: Verdict | null = null;
    for (const candidate of resolution.candidates) {
      if (action.partnerAction !== undefined && candidate.target.villagerId !== null) {
        partner = this.sim.villagers.get(candidate.target.villagerId) ?? null;
        const partnerLock = partner === null ? null : this.lockReason(partner, intent.source);
        if (partnerLock !== null) return partnerLock;
      }
      const verdict = this.checkCandidate(villager, action, intent.source, candidate, partner);
      if (verdict.ok) return verdict;
      firstFailure ??= verdict;
    }
    return firstFailure ?? reject('target_unsuitable', 'no suitable target');
  }

  /** Re-checks preconditions and costs, as the task runner does on arrival. Null when all pass. */
  checkRequirements(ctx: ActionContext): { code: RejectionCode; reason: string } | null {
    for (const spec of ctx.action.preconditions) {
      const why = this.evaluate(spec, ctx);
      if (why !== null && ctx.pendingCart === true && spec.check === 'canCarryHarvest') continue;
      if (why !== null) return { code: 'precondition', reason: why };
    }
    for (const [item, amount] of Object.entries(actionCosts(ctx))) {
      const have = ctx.villager.count(item);
      if (have < amount) return { code: 'missing_resources', reason: `${ctx.villager.name} needs ${amount} ${item} but has ${have}` };
    }
    return null;
  }

  /** Keys of targets other villagers' tasks are working on, so two villagers never chop one tree. */
  reservedBy(key: string, except: Villager): Villager | undefined {
    for (const v of this.sim.villagers.values()) {
      if (v === except || v.task === null) continue;
      const action = this.catalog.get(v.task.actionId);
      if (action?.modifiesTarget === true && reservationKey(v.task.target) === key) return v;
    }
    return undefined;
  }

  private lockReason(villager: Villager, source: IntentSource): Verdict | null {
    if (villager.held) {
      return reject('villager_busy', `${villager.name} is being carried by the user; nobody can give them a task until they are put down`);
    }
    if (villager.busy !== null && source !== 'user') {
      return reject('villager_busy', `${villager.name} is busy working for the user (${villager.busy.reason}); only the user can give them a task now`);
    }
    const task = villager.task;
    if (task !== null && !mayReplace(source, task.source)) {
      return reject('villager_occupied', `${villager.name} is already doing ${task.actionId} (asked by ${task.source}); try another villager or wait`);
    }
    return null;
  }

  /** What others' exclusive actions hold right now: features in use, and tiles stood on. */
  private claims(except: Villager): { features: Set<string>; stands: Set<string> } {
    const out = { features: new Set<string>(), stands: new Set<string>() };
    for (const v of this.sim.villagers.values()) {
      if (v === except || v.task === null) continue;
      const a = this.catalog.get(v.task.actionId);
      if (a?.exclusive === 'target' && v.task.target.featureId !== null) out.features.add(v.task.target.featureId);
      if ((a?.exclusive === 'stand' || a?.exclusive === 'seat') && v.task.stand !== undefined) out.stands.add(`${v.task.stand.x},${v.task.stand.y}`);
    }
    return out;
  }

  private isEndless(candidate: TargetCandidate): boolean {
    const f = candidate.target.featureId === null ? undefined : this.sim.grid.featureById(candidate.target.featureId);
    return f !== undefined && this.sim.kinds.features.get(f.kind)?.harvest?.endless === true;
  }

  private checkCandidate(villager: Villager, action: ActionDefinition, source: IntentSource, candidate: TargetCandidate, partner: Villager | null): Verdict {
    const key = reservationKey(candidate.target);
    // A quarry gives without end and changes nothing: no reservation, nobody's protected ground.
    const endless = this.isEndless(candidate);
    if (action.modifiesTarget && key !== null && !endless) {
      const holder = this.reservedBy(key, villager);
      if (holder !== undefined) return reject('target_reserved', `${holder.name} is already working on the ${candidate.label}`);
    }
    const focus = candidate.target.focus;
    if ((action.modifiesTarget || candidate.target.temporaryFire) && focus !== null && !endless) {
      const why = this.sim.protection.reasonIfProtected(focus.x, focus.y, source);
      if (why !== null) return reject('protected', `${villager.name} may not ${action.title.toLowerCase()} there: ${why}`);
    }
    const ctx: ActionContext = { sim: this.sim, villager, action, target: candidate.target, source };
    let unmet = this.checkRequirements(ctx);
    if (unmet?.code === 'precondition' && villager.cart === undefined && gatherMaterial(action.id) !== undefined
        && pickupPlan(this.sim, this.resolver, villager) !== undefined) {
      unmet = this.checkRequirements({ ...ctx, pendingCart: true });
    }
    if (unmet !== null) return reject(unmet.code, unmet.reason);
    if (partner !== null && partner.task !== null && partner.task.actionId === action.partnerAction) {
      return reject('villager_occupied', `${partner.name} is already in a conversation`);
    }
    if (candidate.target.temporaryFire && focus !== null && [...this.sim.villagers.values()].some((other) =>
      other !== villager && (samePoint(other.position, focus) || (other.task?.target.temporaryFire && other.task.target.focus !== null && samePoint(other.task.target.focus, focus))))) {
      return reject('target_reserved', 'that campfire spot is taken');
    }
    if (action.exclusive === 'seat') {
      const feature = candidate.target.featureId === null ? undefined : this.sim.grid.featureById(candidate.target.featureId);
      if (feature === undefined) return reject('target_missing', 'the seat is gone');
      const taken = new Set([...this.sim.villagers.values()].flatMap((other) =>
        other !== villager && other.task?.actionId === action.id && other.task.target.featureId === feature.id ? [other.task.target.seat ?? 0] : []));
      const seat = firstFreeSeat(feature.w, taken);
      if (seat === undefined) return reject('target_reserved', `every seat on the ${candidate.label} is taken`);
      candidate = { ...candidate, target: { ...candidate.target, seat } };
    }
    const claims = action.exclusive === undefined ? null : this.claims(villager);
    if (claims !== null && action.exclusive === 'target' && candidate.target.featureId !== null && claims.features.has(candidate.target.featureId)) {
      return reject('target_reserved', `someone is already using the ${candidate.label}`);
    }
    if (claims !== null && (action.exclusive === 'stand' || action.exclusive === 'seat')) {
      const free = this.freeStands(villager, action, candidate.goals, claims.stands);
      if (candidate.goals.length > 0 && free.length === 0) return reject('target_reserved', `every place to stand at the ${candidate.label} is taken`);
      candidate = { ...candidate, goals: free };
    }
    const detour = this.storeDetour(villager, action, candidate);
    if (detour !== null && 'reason' in detour) return reject('unreachable', detour.reason);
    if (detour !== null) return { ok: true, approved: { villager, action, candidate, path: detour.path, partner, via: { featureId: detour.featureId }, stand: null } };
    const path = candidate.goals.length === 0 ? [] : this.approach(villager, action, candidate.target, candidate.goals);
    if (path === null) return reject('unreachable', `${villager.name} cannot find a way to the ${candidate.label}`);
    if (action.id === 'campfire') {
      const owner = temporaryFireOwner(this.sim, candidate.target.featureId);
      if (owner === villager) return reject('target_reserved', 'the villager is already tending this temporary fire');
      const expires = owner?.task?.performEndsAtMs;
      if (expires != null) {
        const travel = path.reduce((total, step, index) => total + walkStepMs(this.sim, villager, path[index - 1] ?? villager.position, step), 0);
        if (expires - this.sim.clock.timeMs < travel + MIN_FIRE_VISIT_MS) return reject('target_unsuitable', 'the temporary fire will go out too soon');
      }
    }
    const stand = action.exclusive === 'stand' || action.exclusive === 'seat' ? (path[path.length - 1] ?? villager.position) : null;
    return { ok: true, approved: { villager, action, candidate, path, partner, via: null, stand } };
  }

  /**
   * For a building action: the storehouse to fetch from on the way, with the path to it. Null when
   * nothing needs fetching. A storehouse that cannot be reached is skipped if the villager can
   * contribute anyway, and otherwise is the reason the action cannot start.
   */
  private storeDetour(villager: Villager, action: ActionDefinition, candidate: TargetCandidate): { path: Point[]; featureId: string } | { reason: string } | null {
    if (action.fetchesFromStore !== true || candidate.target.featureId === null) return null;
    const site = this.sim.grid.featureById(candidate.target.featureId);
    const plan = site === undefined ? null : this.sim.construction.fetchPlan(villager, site);
    if (plan === null) return null;
    const path = this.sim.pathfinder.findPath(villager.position, this.resolver.featureGoals(plan.store, 'adjacent'));
    if (path !== null) return { path, featureId: plan.store.id };
    const missing = site === undefined ? {} : this.sim.construction.missing(site);
    const carriesSome = Object.keys(missing).some((i) => villager.count(i) > 0);
    return carriesSome || Object.keys(missing).length === 0 ? null : { reason: `${villager.name} cannot find a way to the storehouse that holds what the ${candidate.label} needs` };
  }

  freeStands(villager: Villager, action: ActionDefinition, goals: Point[], claims = this.claims(villager).stands): Point[] {
    if (action.exclusive !== 'seat' && action.exclusive !== 'stand') return goals;
    if (action.exclusive === 'seat' || action.id === 'campfire') {
      claims = new Set(claims);
      for (const other of this.sim.villagers.values()) {
        if (other !== villager && !other.held) claims.add(`${other.x},${other.y}`);
      }
    }
    return goals.filter((goal) => !claims.has(`${goal.x},${goal.y}`));
  }

  approach(villager: Villager, action: ActionDefinition, target: TargetCandidate['target'], goals: Point[]): Point[] | null {
    const feature = action.exclusive === 'seat' && target.featureId !== null ? this.sim.grid.featureById(target.featureId) : undefined;
    if (feature !== undefined) {
      const front = goals.filter((goal) => goal.y === feature.y + feature.h);
      const matchingSeat = front.filter((goal) => goal.x === feature.x + (target.seat ?? 0));
      for (const preferred of [matchingSeat, front]) {
        if (preferred.length === 0) continue;
        const path = this.sim.pathfinder.findPath(villager.position, preferred);
        if (path !== null) return path;
      }
    }
    return this.sim.pathfinder.findPath(villager.position, goals);
  }

  private evaluate(spec: ConditionSpec, ctx: ActionContext): string | null {
    if (spec.anyOf !== undefined) {
      const reasons: string[] = [];
      for (const option of spec.anyOf) {
        const why = this.evaluate(option, ctx);
        if (why === null) return null;
        reasons.push(why);
      }
      return reasons.join(', and ');
    }
    return this.catalog.rules.conditions.require(spec.check).check(ctx, spec.params ?? {});
  }
}

/** What a task reserves: a feature by id, otherwise a tile. Villager and on-the-spot targets reserve nothing. */
export function reservationKey(target: { featureId: string | null; focus: Point | null; villagerId: string | null }): string | null {
  if (target.featureId !== null) return `feature:${target.featureId}`;
  if (target.villagerId !== null || target.focus === null) return null;
  return `tile:${target.focus.x},${target.focus.y}`;
}

function reject(code: RejectionCode, reason: string): Verdict {
  return { ok: false, code, reason };
}
