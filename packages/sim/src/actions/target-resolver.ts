import { ALL_DIRECTIONS, formatPoint, octile, type Point } from '../core/geometry.js';
import type { RejectionCode } from '../events.js';
import type { TaskTarget, Villager } from '../villagers/villager.js';
import { hasTag } from '../world/kinds.js';
import type { Feature } from '../world/tile-grid.js';
import type { ActionDefinition, IntentTarget, StandMode } from './action-types.js';
import type { RuleRegistries } from './rules.js';
import type { SimServices } from './sim-services.js';

/** One concrete thing an intent could mean, e.g. one tree in "chop a tree in forest_1". */
export interface TargetCandidate {
  readonly target: TaskTarget;
  /** Tiles to stand on; empty means act where the villager stands. */
  readonly goals: Point[];
  /** "tree at 12,5", "Otto", "pond_1 at 30,8". */
  readonly label: string;
}

export type Resolution =
  | { readonly ok: true; readonly candidates: readonly TargetCandidate[] }
  | { readonly ok: false; readonly code: RejectionCode; readonly reason: string };

/** How many concrete candidates a broad target ("nearest", a landmark) is narrowed to before path checks. */
const MAX_CANDIDATES = 6;

/**
 * Turns an intent's target into concrete candidates for the validator to check in order: a
 * feature, a tile or a villager, plus the tiles the villager could stand on to act on it.
 */
export class TargetResolver {
  private readonly sim: SimServices;
  private readonly rules: RuleRegistries;

  constructor(sim: SimServices, rules: RuleRegistries) {
    this.sim = sim;
    this.rules = rules;
  }

  resolve(villager: Villager, action: ActionDefinition, target: IntentTarget): Resolution {
    const spec = action.target;
    if (!spec.accepts.includes(target.type)) {
      return fail('bad_target', `${action.id} takes a target of type ${spec.accepts.join(' or ')}, not ${target.type}`);
    }
    switch (target.type) {
      case 'none':
        return this.resolveNone(villager, action);
      case 'tile':
        return this.resolveTile(action, target.x, target.y);
      case 'feature': {
        const f = this.sim.grid.featureById(target.featureId);
        if (f === undefined) return fail('target_missing', `there is no feature ${target.featureId}`);
        return this.single(this.featureCandidate(action, f, 'feature'));
      }
      case 'landmark':
        return this.resolveLandmark(villager, action, target.landmarkId);
      case 'villager': {
        const other = this.sim.villagers.get(target.villagerId);
        if (other === undefined) return fail('target_missing', `there is no villager ${target.villagerId}`);
        if (other.id === villager.id) return fail('target_unsuitable', `${villager.name} cannot ${action.id} with themself`);
        const focus = other.position;
        return ok([{ target: { kind: 'villager', focus, featureId: null, landmarkId: null, villagerId: other.id }, goals: this.goals(focus, 'adjacent'), label: other.name }]);
      }
    }
  }

  /** Stand tiles for a target, recomputed when a walk has to be re-planned. */
  goalsFor(action: ActionDefinition, target: TaskTarget): Point[] {
    if (target.featureId !== null && action.target.stand !== 'here') {
      const f = this.sim.grid.featureById(target.featureId);
      if (f !== undefined) return this.featureGoals(f, action.target.stand);
    }
    if (target.villagerId !== null) {
      const other = this.sim.villagers.get(target.villagerId);
      return other === undefined ? [] : this.goals(other.position, 'adjacent');
    }
    return target.focus === null || action.target.stand === 'here' ? [] : this.goals(target.focus, action.target.stand);
  }

  /** Why the target no longer suits the action (felled, dried up...), or null if it still does. */
  stillValid(action: ActionDefinition, target: TaskTarget): string | null {
    if (target.featureId !== null) {
      const f = this.sim.grid.featureById(target.featureId);
      if (f === undefined) return 'the target is gone';
      const tag = action.target.featureTag;
      const kind = this.sim.kinds.features.get(f.kind);
      const fallback = action.target.fallbackTag;
      if (tag !== undefined && (kind === undefined || (!hasTag(kind, tag) && (fallback === undefined || !hasTag(kind, fallback))))) return `the ${f.kind.replace(/_/g, ' ')} no longer suits ${action.id}`;
    }
    if (target.villagerId !== null && !this.sim.villagers.has(target.villagerId)) return 'the other villager has left';
    const rule = action.target.tileRule === undefined ? undefined : this.rules.tiles.get(action.target.tileRule);
    if (rule !== undefined && target.focus !== null && target.featureId === null) return rule.check(this.sim, target.focus.x, target.focus.y, 'world');
    return null;
  }

  private resolveNone(villager: Villager, action: ActionDefinition): Resolution {
    const spec = action.target;
    if (spec.whenNone === 'self' || spec.stand === 'here') {
      return ok([{ target: { kind: 'none', focus: null, featureId: null, landmarkId: null, villagerId: null }, goals: [], label: 'the spot' }]);
    }
    // Fog keeps strolls short; the weather says how short.
    const fogRadius = this.sim.weather.effects.wanderRadius;
    const radius = spec.whenNone === 'random_nearby' && fogRadius !== null ? Math.min(fogRadius, spec.searchRadius ?? 10) : (spec.searchRadius ?? 10);
    if (spec.whenNone === 'random_nearby') {
      const picks: TargetCandidate[] = [];
      for (let i = 0; i < MAX_CANDIDATES * 2 && picks.length < MAX_CANDIDATES; i++) {
        const x = villager.x + this.sim.rng.int(-radius, radius + 1);
        const y = villager.y + this.sim.rng.int(-radius, radius + 1);
        if (!this.sim.grid.inBounds(x, y) || (x === villager.x && y === villager.y)) continue;
        const c = this.tileCandidate(action, x, y);
        if (c.ok) picks.push(c.candidate);
      }
      return picks.length > 0 ? ok(picks) : fail('target_unsuitable', `${villager.name} sees nowhere to go nearby`);
    }
    // Nearest: scan the square around the villager, closest first; then the fallback tag, if any.
    let found = this.scan(villager, action, radius, action.target.featureTag);
    if (found.length === 0 && action.target.fallbackTag !== undefined) found = this.scan(villager, action, radius, action.target.fallbackTag);
    if (found.length === 0) return fail('target_unsuitable', `there is no ${this.wanted(action)} within ${radius} tiles of ${villager.name}`);
    return ok(found.slice(0, MAX_CANDIDATES).map((f) => f.c));
  }

  private resolveTile(action: ActionDefinition, x: number, y: number): Resolution {
    if (!Number.isInteger(x) || !Number.isInteger(y) || !this.sim.grid.inBounds(x, y)) {
      return fail('bad_target', `tile ${x},${y} is off the map (${this.sim.grid.width} x ${this.sim.grid.height})`);
    }
    if (action.target.featureTag !== undefined) {
      const f = this.sim.grid.featureAt(x, y);
      if (f === undefined) return fail('target_missing', `there is no ${this.wanted(action)} at ${formatPoint({ x, y })}`);
      return this.single(this.featureCandidate(action, f, 'tile'));
    }
    const c = this.tileCandidate(action, x, y);
    return c.ok ? ok([c.candidate]) : fail('target_unsuitable', c.reason);
  }

  private resolveLandmark(villager: Villager, action: ActionDefinition, landmarkId: string): Resolution {
    const landmark = this.sim.landmarks.get(landmarkId);
    if (landmark === undefined) return fail('target_missing', `there is no landmark ${landmarkId}`);
    const found: { d: number; c: TargetCandidate }[] = [];
    for (const t of landmark.tiles) {
      const p = this.sim.grid.pointOf(t);
      const here = this.sim.grid.featureAt(p.x, p.y);
      if (action.target.featureTag !== undefined && here !== undefined && (here.x !== p.x || here.y !== p.y)) continue;
      const c = this.candidateAt(action, p.x, p.y);
      if (c !== undefined) found.push({ d: octile(villager.position, p), c: { ...c, target: { ...c.target, landmarkId } } });
    }
    found.sort((a, b) => a.d - b.d);
    if (found.length === 0) return fail('target_unsuitable', `${landmarkId} has no ${this.wanted(action)}`);
    return ok(found.slice(0, MAX_CANDIDATES).map((f) => f.c));
  }

  private scan(villager: Villager, action: ActionDefinition, radius: number, tag: string | undefined): { d: number; c: TargetCandidate }[] {
    const found: { d: number; c: TargetCandidate }[] = [];
    const g = this.sim.grid;
    for (let y = Math.max(0, villager.y - radius); y <= Math.min(g.height - 1, villager.y + radius); y++) {
      for (let x = Math.max(0, villager.x - radius); x <= Math.min(g.width - 1, villager.x + radius); x++) {
        const f = g.featureAt(x, y);
        // A multi-tile feature is a candidate once, at its anchor.
        if (tag !== undefined && f !== undefined && (f.x !== x || f.y !== y)) continue;
        const c = this.candidateAt(action, x, y, tag);
        if (c !== undefined) found.push({ d: octile(villager.position, { x, y }), c });
      }
    }
    return found.sort((a, b) => a.d - b.d);
  }

  /** A candidate at a tile if it suits the action, else undefined. Used by broad searches. */
  private candidateAt(action: ActionDefinition, x: number, y: number, tag: string | undefined = action.target.featureTag): TargetCandidate | undefined {
    if (tag !== undefined) {
      const f = this.sim.grid.featureAt(x, y);
      if (f === undefined) return undefined;
      // A scan looks for exactly one tag at a time, so the fallback is only tried when nothing has the first.
      const r = this.featureCandidate(action, f, 'feature', tag, false);
      return r.ok ? r.candidate : undefined;
    }
    const r = this.tileCandidate(action, x, y);
    return r.ok ? r.candidate : undefined;
  }

  private featureCandidate(
    action: ActionDefinition,
    f: Feature,
    kind: 'feature' | 'tile',
    tag: string | undefined = action.target.featureTag,
    allowFallback = true,
  ): { ok: true; candidate: TargetCandidate } | { ok: false; code: RejectionCode; reason: string } {
    const featureKind = this.sim.kinds.features.get(f.kind);
    const label = `${featureKind?.label ?? f.kind} at ${formatPoint(f)}`;
    const fallback = action.target.fallbackTag;
    const fits = (t: string | undefined): boolean => t !== undefined && featureKind !== undefined && hasTag(featureKind, t);
    if (tag !== undefined && !fits(tag) && !(allowFallback && fits(fallback))) {
      return { ok: false, code: 'target_unsuitable', reason: `the ${label} is not something to ${action.title.toLowerCase()}` };
    }
    const focus = { x: f.x, y: f.y };
    return { ok: true, candidate: { target: { kind, focus, featureId: f.id, landmarkId: null, villagerId: null }, goals: this.featureGoals(f, action.target.stand), label } };
  }

  /** Where to stand for a feature: on it if allowed and walkable, else on any tile touching its footprint. */
  private featureGoals(f: Feature, stand: StandMode): Point[] {
    if (stand === 'here') return [];
    const g = this.sim.grid;
    if (stand === 'on' && f.w === 1 && f.h === 1 && this.sim.walk.isWalkable(f.x, f.y)) return [{ x: f.x, y: f.y }];
    const out: Point[] = [];
    for (let y = f.y - 1; y <= f.y + f.h; y++) {
      for (let x = f.x - 1; x <= f.x + f.w; x++) {
        const inside = x >= f.x && x < f.x + f.w && y >= f.y && y < f.y + f.h;
        if (!inside && g.inBounds(x, y) && this.sim.walk.isWalkable(x, y)) out.push({ x, y });
      }
    }
    return out;
  }

  private tileCandidate(action: ActionDefinition, x: number, y: number): { ok: true; candidate: TargetCandidate } | { ok: false; reason: string } {
    const ruleId = action.target.tileRule;
    if (ruleId !== undefined) {
      const why = this.rules.tiles.require(ruleId).check(this.sim, x, y, 'world');
      if (why !== null) return { ok: false, reason: why };
    } else if (action.target.stand === 'on' && !this.sim.walk.isWalkable(x, y) && this.goals({ x, y }, 'adjacent').length === 0) {
      return { ok: false, reason: `tile ${formatPoint({ x, y })} cannot be reached on foot` };
    }
    const focus = { x, y };
    return { ok: true, candidate: { target: { kind: 'tile', focus, featureId: null, landmarkId: null, villagerId: null }, goals: this.goals(focus, action.target.stand), label: formatPoint(focus) } };
  }

  private goals(focus: Point, stand: StandMode): Point[] {
    if (stand === 'here') return [];
    if (stand === 'on' && this.sim.walk.isWalkable(focus.x, focus.y)) return [focus];
    const out: Point[] = [];
    for (const o of ALL_DIRECTIONS) {
      const p = { x: focus.x + o.dx, y: focus.y + o.dy };
      if (this.sim.walk.isWalkable(p.x, p.y)) out.push(p);
    }
    return out;
  }

  private single(r: { ok: true; candidate: TargetCandidate } | { ok: false; code: RejectionCode; reason: string }): Resolution {
    return r.ok ? ok([r.candidate]) : r;
  }

  private wanted(action: ActionDefinition): string {
    if (action.target.featureTag !== undefined) return `${action.target.featureTag.replace(/_/g, ' ')} feature`;
    if (action.target.tileRule !== undefined) return this.rules.tiles.get(action.target.tileRule)?.describe ?? 'suitable tile';
    return 'suitable place';
  }
}

function ok(candidates: readonly TargetCandidate[]): Resolution {
  return { ok: true, candidates };
}

function fail(code: RejectionCode, reason: string): Resolution {
  return { ok: false, code, reason };
}
