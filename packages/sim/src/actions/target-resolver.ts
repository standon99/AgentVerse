import { woodPreference } from '../autonomy/wood-targets.js';
import { directionTowards, formatPoint, octile, ORTHOGONAL, type Direction, type Point } from '../core/geometry.js';
import type { RejectionCode } from '../events.js';
import type { TaskTarget, Villager } from '../villagers/villager.js';
import { hasTag } from '../world/kinds.js';
import type { Feature } from '../world/tile-grid.js';
import { campfireTileFree, nearbyCampfires } from './campfires.js';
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
    if (spec.animal === true) return this.resolveAnimal(villager, action, target);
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
        const t: TaskTarget = { kind: 'villager', focus, featureId: null, landmarkId: null, villagerId: other.id };
        const goals = this.standTiles(action, t, villager.position);
        if (goals.length === 0) return fail('target_unsuitable', `there is nowhere to stand beside ${other.name}`);
        return ok([{ target: t, goals, label: other.name }]);
      }
    }
  }

  /**
   * The tiles the villager may perform from, recomputed when a walk has to be re-planned. This is
   * the place rule: stand mode (beside it, squarely beside it, in front of its counter) and the
   * action's own rule for the tile (a bank, open ground, a door). For an action done on the spot
   * with a rule, it is empty when `from` already fits and otherwise the nearest tiles that do.
   */
  goalsFor(action: ActionDefinition, target: TaskTarget, from?: Point): Point[] {
    return this.standTiles(action, target, from);
  }

  /** Whether the villager may perform the action from `at` against the target. */
  placeFits(action: ActionDefinition, at: Point, target: TaskTarget): boolean {
    const spec = action.target;
    if (action.id === 'campfire' && target.kind === 'none') return true;
    if (spec.stand === 'here') return spec.standRule === undefined || this.placeRuleOk(spec.standRule, at, target);
    return this.standTiles(action, target, at).some((p) => p.x === at.x && p.y === at.y);
  }

  /** The way to face while performing from `from`: towards the target (its nearest tile), or away from it. Null: keep facing as it is. */
  facingFor(action: ActionDefinition, from: Point, target: TaskTarget): Direction | null {
    if (action.exclusive === 'seat') return 's';
    const rect = this.subject(target);
    if (rect === null) return null;
    if (from.x >= rect.x && from.x < rect.x + rect.w && from.y >= rect.y && from.y < rect.y + rect.h) return null;
    const nearest = { x: Math.min(rect.x + rect.w - 1, Math.max(rect.x, from.x)), y: Math.min(rect.y + rect.h - 1, Math.max(rect.y, from.y)) };
    const toward = directionTowards(from, nearest);
    return action.target.facing === 'away' ? OPPOSITE[toward] : toward;
  }

  /** Why the target no longer suits the action (felled, dried up...), or null if it still does. */
  stillValid(action: ActionDefinition, target: TaskTarget): string | null {
    if (target.temporaryFire && target.featureId === null && target.focus !== null && !campfireTileFree(this.sim, target.focus)) return 'the campfire tile is no longer free';
    if (target.featureId !== null) {
      const f = this.sim.grid.featureById(target.featureId);
      if (f === undefined) return 'the target is gone';
      const tag = action.target.featureTag;
      const kind = this.sim.kinds.features.get(f.kind);
      const fallback = action.target.fallbackTag;
      if (tag !== undefined && (kind === undefined || (!hasTag(kind, tag) && (fallback === undefined || !hasTag(kind, fallback))))) return `the ${f.kind.replace(/_/g, ' ')} no longer suits ${action.id}`;
    }
    if (target.villagerId !== null && !this.sim.villagers.has(target.villagerId)) return 'the other villager has left';
    if (target.animalId !== undefined && target.animalId !== null) {
      const a = this.sim.animals.get(target.animalId);
      if (a === undefined || a.held) return 'the animal is gone';
      if (this.sim.animals.species(a.species)?.wild) return 'wild animals cannot be tended';
    }
    const rule = action.target.tileRule === undefined ? undefined : this.rules.tiles.get(action.target.tileRule);
    if (rule !== undefined && target.focus !== null && target.featureId === null) return rule.check(this.sim, target.focus.x, target.focus.y, 'world');
    return null;
  }

  private resolveNone(villager: Villager, action: ActionDefinition): Resolution {
    if (action.id === 'campfire') return this.resolveCampfire(villager, action);
    const spec = action.target;
    if (spec.whenNone === 'self' || spec.stand === 'here') {
      const t: TaskTarget = { kind: 'none', focus: null, featureId: null, landmarkId: null, villagerId: null };
      const goals = this.standTiles(action, t, villager.position);
      // A rule the tile it stands on breaks, and nowhere near that keeps it.
      if (spec.standRule !== undefined && goals.length === 0 && !this.placeRuleOk(spec.standRule, villager.position, t)) {
        return fail('target_unsuitable', `there is no fitting place within reach to ${action.title.toLowerCase()}: it needs ${this.placeRuleDescribe(spec.standRule)}`);
      }
      return ok([{ target: t, goals, label: 'the spot' }]);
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
    if (action.id === 'store') {
      const stores = this.sim.stock.storehouses()
        .sort((a, b) => octile(villager.position, a) - octile(villager.position, b))
        .flatMap((store) => {
          const candidate = this.featureCandidate(action, store, 'feature');
          return candidate.ok ? [candidate.candidate] : [];
        });
      return stores.length > 0 ? ok(stores) : fail('target_unsuitable', 'there is no finished storehouse');
    }
    let found = this.scan(villager, action, radius, action.target.featureTag);
    if (found.length === 0 && action.target.fallbackTag !== undefined) found = this.scan(villager, action, radius, action.target.fallbackTag);
    if (found.length === 0) return fail('target_unsuitable', `there is no ${this.wanted(action)} within ${radius} tiles of ${villager.name}`);
    return ok(this.orderCandidates(action, found));
  }

  private resolveCampfire(villager: Villager, action: ActionDefinition): Resolution {
    const fires = nearbyCampfires(this.sim, villager);
    if (fires.length > 0) {
      const candidates = fires.flatMap((fire) => {
        const result = this.featureCandidate(action, fire, 'feature');
        return result.ok ? [result.candidate] : [];
      });
      return candidates.length > 0 ? ok(candidates) : fail('target_unsuitable', 'there is nowhere to sit beside a nearby campfire');
    }
    const forward = ORTHOGONAL.find(({ dir }) => dir === villager.facing) ?? ORTHOGONAL.find(({ dir }) => dir === villager.facing[0]);
    const sides = forward === undefined ? ORTHOGONAL : [forward, ...ORTHOGONAL.filter((side) => side !== forward)];
    const candidates = sides.flatMap(({ dx, dy }): TargetCandidate[] => {
      const focus = { x: villager.x + dx, y: villager.y + dy };
      if (!campfireTileFree(this.sim, focus)) return [];
      return [{ target: { kind: 'tile', focus, featureId: null, landmarkId: null, villagerId: null, temporaryFire: true }, goals: [villager.position], label: 'campfire spot' }];
    });
    return candidates.length > 0 ? ok(candidates) : fail('target_unsuitable', 'there is no free tile beside the villager for a campfire');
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
    if (found.length === 0) return fail('target_unsuitable', `${landmarkId} has no ${this.wanted(action)}`);
    return ok(this.orderCandidates(action, found));
  }

  private orderCandidates(action: ActionDefinition, found: { d: number; c: TargetCandidate }[]): TargetCandidate[] {
    if (action.id !== 'chop_tree') return found.sort((a, b) => a.d - b.d).slice(0, MAX_CANDIDATES).map(({ c }) => c);
    return found.map(({ d, c }) => ({ d, c, preference: c.target.focus === null ? 2 : woodPreference(c.target.focus, this.sim) }))
      .sort((a, b) => a.preference - b.preference || a.d - b.d)
      .map(({ c }) => c);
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
    return found;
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
    const target: TaskTarget = { kind, focus, featureId: f.id, landmarkId: null, villagerId: null };
    const goals = this.standTiles(action, target);
    if (action.target.stand !== 'here' && goals.length === 0) return { ok: false, code: 'target_unsuitable', reason: `there is nowhere to stand beside the ${label} to ${action.title.toLowerCase()}` };
    return { ok: true, candidate: { target, goals, label } };
  }

  /** Where to stand for a feature with no rule of the action's own: on it if walkable and asked, else touching its footprint. */
  featureGoals(f: Feature, stand: StandMode): Point[] {
    if (stand === 'here') return [];
    return this.around({ x: f.x, y: f.y, w: f.w, h: f.h }, stand).filter((p) => this.sim.walk.isWalkable(p.x, p.y));
  }

  /** The subject of an action: what the villager stands beside, as a rectangle of tiles. */
  private subject(target: TaskTarget): { x: number; y: number; w: number; h: number } | null {
    if (target.featureId !== null) {
      const f = this.sim.grid.featureById(target.featureId);
      return f === undefined ? null : { x: f.x, y: f.y, w: f.w, h: f.h };
    }
    if (target.animalId !== undefined && target.animalId !== null) {
      const a = this.sim.animals.get(target.animalId);
      return a === undefined ? null : { x: a.x, y: a.y, w: 1, h: 1 };
    }
    if (target.villagerId !== null) {
      const v = this.sim.villagers.get(target.villagerId);
      return v === undefined ? null : { x: v.x, y: v.y, w: 1, h: 1 };
    }
    return target.focus === null ? null : { x: target.focus.x, y: target.focus.y, w: 1, h: 1 };
  }

  /** Tiles around a rectangle by stand mode, in a fixed order. Not yet filtered for walking. */
  private around(r: { x: number; y: number; w: number; h: number }, stand: StandMode): Point[] {
    const out: Point[] = [];
    if (stand === 'on' && r.w === 1 && r.h === 1 && this.sim.walk.isWalkable(r.x, r.y)) return [{ x: r.x, y: r.y }];
    if (stand === 'south') {
      for (let x = r.x; x < r.x + r.w; x++) out.push({ x, y: r.y + r.h });
      return out;
    }
    if (stand === 'orthogonal') {
      for (let x = r.x; x < r.x + r.w; x++) out.push({ x, y: r.y - 1 });
      for (let y = r.y; y < r.y + r.h; y++) out.push({ x: r.x - 1, y }, { x: r.x + r.w, y });
      for (let x = r.x; x < r.x + r.w; x++) out.push({ x, y: r.y + r.h });
      return out;
    }
    for (let y = r.y - 1; y <= r.y + r.h; y++) {
      for (let x = r.x - 1; x <= r.x + r.w; x++) {
        const inside = x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
        if (!inside) out.push({ x, y });
      }
    }
    return out;
  }

  private standTiles(action: ActionDefinition, target: TaskTarget, from?: Point): Point[] {
    const spec = action.target;
    if (spec.stand === 'here') return spec.standRule === undefined || from === undefined ? [] : this.nearbyFitting(spec.standRule, target, from);
    const rect = this.subject(target);
    if (rect === null) return [];
    // Walking up to another villager is always beside them, never on them.
    const stand: StandMode = spec.stand === 'on' && target.villagerId !== null ? 'adjacent' : spec.stand;
    return this.around(rect, stand).filter((p) => this.sim.walk.isWalkable(p.x, p.y) && (spec.standRule === undefined || this.placeRuleOk(spec.standRule, p, target)));
  }

  /** For an action done where it stands: nothing to do if the tile fits, else the nearest tiles that do. */
  private nearbyFitting(ruleId: string, target: TaskTarget, from: Point): Point[] {
    if (this.placeRuleOk(ruleId, from, target)) return [];
    const found: Point[] = [];
    for (let r = 1; r <= PLACE_SEARCH && found.length < 6; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const p = { x: from.x + dx, y: from.y + dy };
          if (this.sim.walk.isWalkable(p.x, p.y) && this.placeRuleOk(ruleId, p, target)) found.push(p);
        }
      }
    }
    return found;
  }

  private placeRuleOk(ruleId: string, at: Point, target: TaskTarget): boolean {
    return this.rules.places.require(ruleId).check(this.sim, at, target) === null;
  }

  private placeRuleDescribe(ruleId: string): string {
    return this.rules.places.require(ruleId).describe;
  }

  /** Animals to tend: the nearest idle or grazing ones, an animal at a tile, or those in a place. */
  private resolveAnimal(villager: Villager, action: ActionDefinition, target: IntentTarget): Resolution {
    const tendable = this.sim.animals.tendable();
    let pool = tendable;
    if (target.type === 'tile') {
      pool = tendable.filter((a) => a.x === target.x && a.y === target.y);
      if (pool.length === 0) return fail('target_missing', `there is no idle animal at ${formatPoint({ x: target.x, y: target.y })}`);
    } else if (target.type === 'landmark') {
      const landmark = this.sim.landmarks.get(target.landmarkId);
      if (landmark === undefined) return fail('target_missing', `there is no landmark ${target.landmarkId}`);
      const tiles = new Set(landmark.tiles);
      pool = tendable.filter((a) => tiles.has(this.sim.grid.index(a.x, a.y)));
    } else {
      const radius = action.target.searchRadius ?? 12;
      pool = tendable.filter((a) => octile(villager.position, a) <= radius);
    }
    const found: TargetCandidate[] = [];
    for (const a of [...pool].sort((p, q) => octile(villager.position, p) - octile(villager.position, q) || (p.id < q.id ? -1 : 1))) {
      const t: TaskTarget = { kind: 'tile', focus: { x: a.x, y: a.y }, featureId: null, landmarkId: target.type === 'landmark' ? target.landmarkId : null, villagerId: null, animalId: a.id };
      const goals = this.standTiles(action, t, villager.position);
      if (goals.length > 0) found.push({ target: t, goals, label: `${a.species} at ${formatPoint(a)}` });
      if (found.length >= MAX_CANDIDATES) break;
    }
    return found.length > 0 ? ok(found) : fail('target_unsuitable', `there is no idle animal to ${action.title.toLowerCase()} within reach of ${villager.name}`);
  }

  private tileCandidate(action: ActionDefinition, x: number, y: number): { ok: true; candidate: TargetCandidate } | { ok: false; reason: string } {
    const ruleId = action.target.tileRule;
    if (ruleId !== undefined) {
      const why = this.rules.tiles.require(ruleId).check(this.sim, x, y, 'world');
      if (why !== null) return { ok: false, reason: why };
    }
    const focus = { x, y };
    const target: TaskTarget = { kind: 'tile', focus, featureId: null, landmarkId: null, villagerId: null };
    const goals = this.standTiles(action, target);
    // Somewhere to stand that suits the action, or it is no target: never perform from afar.
    if (action.target.stand !== 'here' && goals.length === 0) return { ok: false, reason: `there is nowhere to stand to ${action.title.toLowerCase()} at ${formatPoint(focus)}` };
    return { ok: true, candidate: { target, goals, label: formatPoint(focus) } };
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

/** Which way is the opposite way. */
const OPPOSITE: Readonly<Record<Direction, Direction>> = { n: 's', ne: 'sw', e: 'w', se: 'nw', s: 'n', sw: 'ne', w: 'e', nw: 'se' };

/** How far from where it stands a villager looks for a tile that fits an on-the-spot action. */
const PLACE_SEARCH = 8;

function ok(candidates: readonly TargetCandidate[]): Resolution {
  return { ok: true, candidates };
}

function fail(code: RejectionCode, reason: string): Resolution {
  return { ok: false, code, reason };
}
