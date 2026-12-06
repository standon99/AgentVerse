import type { Point } from '../core/geometry.js';
import type { IntentSource, RejectionCode } from '../events.js';
import type { Villager } from '../villagers/villager.js';
import type { ActionCatalog } from './action-catalog.js';
import type { ActionDefinition, ConditionSpec, Intent } from './action-types.js';
import type { ActionContext, SimServices } from './sim-services.js';
import { TargetResolver, type TargetCandidate } from './target-resolver.js';

/** An intent that passed every check, with the concrete target and path chosen. */
export interface ApprovedIntent {
  readonly villager: Villager;
  readonly action: ActionDefinition;
  readonly candidate: TargetCandidate;
  readonly path: Point[];
  /** The chat partner, for two-villager actions. */
  readonly partner: Villager | null;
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
      if (why !== null) return { code: 'precondition', reason: why };
    }
    for (const [item, amount] of Object.entries(ctx.action.costs)) {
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

  private checkCandidate(villager: Villager, action: ActionDefinition, source: IntentSource, candidate: TargetCandidate, partner: Villager | null): Verdict {
    const key = reservationKey(candidate.target);
    if (action.modifiesTarget && key !== null) {
      const holder = this.reservedBy(key, villager);
      if (holder !== undefined) return reject('target_reserved', `${holder.name} is already working on the ${candidate.label}`);
    }
    const focus = candidate.target.focus;
    if (action.modifiesTarget && focus !== null) {
      const why = this.sim.protection.reasonIfProtected(focus.x, focus.y, source);
      if (why !== null) return reject('protected', `${villager.name} may not ${action.title.toLowerCase()} there: ${why}`);
    }
    const ctx: ActionContext = { sim: this.sim, villager, action, target: candidate.target, source };
    const unmet = this.checkRequirements(ctx);
    if (unmet !== null) return reject(unmet.code, unmet.reason);
    if (partner !== null && partner.task !== null && partner.task.actionId === action.partnerAction) {
      return reject('villager_occupied', `${partner.name} is already in a conversation`);
    }
    const path = candidate.goals.length === 0 ? [] : this.sim.pathfinder.findPath(villager.position, candidate.goals);
    if (path === null) return reject('unreachable', `${villager.name} cannot find a way to the ${candidate.label}`);
    return { ok: true, approved: { villager, action, candidate, path, partner } };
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
