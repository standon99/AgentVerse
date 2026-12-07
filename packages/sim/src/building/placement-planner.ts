import { ORTHOGONAL, formatPoint, normalizeRect, type Point, type Rect } from '../core/geometry.js';
import { MinHeap } from '../core/min-heap.js';
import type { AnimalSystem } from '../animals/animal-system.js';
import { MAX_ANIMALS } from '../animals/species.js';
import type { PlacementRejection, PlacementSource } from '../events.js';
import type { WorldWalkability } from '../villagers/pathfinder.js';
import type { Villager } from '../villagers/villager.js';
import { footprintOf, hasTag, type FeatureKind, type KindRegistries } from '../world/kinds.js';
import type { LandmarkIndex } from '../world/landmarks.js';
import type { ProtectionPolicy } from '../world/protection.js';
import { footprintTiles, type DamAxis, type TileGrid } from '../world/tile-grid.js';
import type { WorldEditor } from '../world/world-editor.js';
import { assessSiting, isOnDoorstep, isRoadOrBridge, sitingSentence, sitingView } from './siting.js';
import { DAM_NOT_STRAIGHT, planDam, type DamObjection } from './dam-planner.js';
import type { PlaceableCatalog, PlaceableDefinition, PlacementForm } from './placeables.js';

/** A place named by a landmark id, a villager id, or a tile. */
export type PlaceRef = string | Point;

/** Stable placement reference for the starting centre, before the village has a town landmark. */
export const VILLAGE_CENTRE_REF = '@village-centre';

/** "Put a hut near the well", "a road from A to B": what is asked, not the exact tiles. */
export interface PlacementRequest {
  readonly placeable: string;
  readonly source: PlacementSource;
  readonly near?: PlaceRef;
  readonly at?: Point;
  readonly from?: PlaceRef;
  readonly to?: PlaceRef;
  readonly around?: string | Rect;
  /** For rectangles (farm plots): width and height, 2 to 8 each. */
  readonly size?: { readonly w: number; readonly h: number };
}

/** One piece of a plan: a footprint that becomes one construction site (or appears at once). */
export interface PlannedPiece {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** The placeable this piece is built as; a road may contain bridge pieces, a wall gate pieces. */
  readonly placeable: string;
  /** Set on each tile of a dam: the crest it shares, and whether this tile is the spillway. */
  readonly absorbed?: true;
  readonly dam?: { readonly crest: number; readonly spillway: boolean; readonly axis: DamAxis };
}

export interface PlacementPlan {
  readonly placeable: string;
  readonly form: PlacementForm;
  readonly pieces: readonly PlannedPiece[];
  readonly tiles: readonly Point[];
  /**
   * For each tile in `tiles` (same order), what will be built on it: the placeable id of its
   * piece. A wall run lists "gate" where a gate goes, a road lists "bridge" over water, and so on.
   * The order is the order the sites are made in.
   */
  readonly tileKinds: readonly string[];
  readonly cost: Readonly<Record<string, number>>;
  readonly workMs: number;
  readonly summary: string;
  readonly advice: readonly string[];
}

export type PlanOutcome = { readonly ok: true; readonly plan: PlacementPlan } | { readonly ok: false; readonly code: PlacementRejection; readonly reason: string };

/** Longest bridge: wider water needs a different crossing. */
export const MAX_SPAN = 5;
const MAX_LINE = 120;
const MAX_RING = 100;
const NEAR_RADIUS = 16;
const MAX_GATE_ROUNDS = 12;

export interface PlannerDeps {
  readonly grid: TileGrid;
  readonly kinds: KindRegistries;
  readonly protection: ProtectionPolicy;
  readonly walk: WorldWalkability;
  readonly landmarks: LandmarkIndex;
  readonly villagers: ReadonlyMap<string, Villager>;
  readonly catalog: PlaceableCatalog;
  readonly editor: WorldEditor;
  readonly animals: AnimalSystem;
  /** Where the village started; seeds connectivity checks when no villager stands anywhere useful. */
  readonly start: Point;
}

/**
 * Turns a rough placement request into exact tiles, or a readable reason why not. The model (or
 * the user) only picks what and roughly where; this decides the geometry:
 *
 * - buildings and farm plots: the nearest free spot that fits, reachable on foot, and (for things
 *   that block walking) never cutting anyone off, with siting rules guiding the choice;
 * - bridges: the narrowest straight crossing near the place, up to `MAX_SPAN` tiles;
 * - roads: a route that prefers existing roads, avoids farms and obstacles, and turns water
 *   crossings into bridge pieces;
 * - walls and fences: a route or a ring around the place, with gates where roads pass and wherever
 *   they are needed so nobody is sealed in or out.
 *
 * It changes nothing; `World.place` commits a plan.
 */
export class PlacementPlanner {
  private readonly d: PlannerDeps;

  constructor(deps: PlannerDeps) {
    this.d = deps;
  }

  plan(req: PlacementRequest): PlanOutcome {
    const def = this.d.catalog.get(req.placeable);
    if (def === undefined) {
      return fail('unknown_placeable', `there is nothing called "${req.placeable}" to place; choose one of: ${this.d.catalog.all().map((p) => p.id).join(', ')}`);
    }
    const given = [req.near !== undefined, req.at !== undefined, req.from !== undefined || req.to !== undefined, req.around !== undefined];
    if (given.filter(Boolean).length !== 1) return fail('bad_request', `say where with exactly one of: ${def.forms.map(formHint).join(', ')}`);
    const form: PlacementForm = given[0] ? 'near' : given[1] ? 'at' : given[2] ? 'from_to' : 'around';
    if (!def.forms.includes(form)) return fail('bad_request', `a ${def.title.toLowerCase()} is placed ${def.forms.map(formHint).join(' or ')}, not ${formHint(form)}`);

    if (def.id === 'dam' || def.id === 'great_dam') return this.planDam(def, form, req);
    const result = this.dispatch(def, form, req);
    if (!result.ok) return result;
    return { ok: true, plan: this.finish(def, form, result.pieces, result.note, result.advice) };
  }

  /**
   * A dam is a straight run across a valley. The drag says the line; a single tile is laid across
   * the flow there. The dam planner fits it to the crossing and previews the lake.
   */
  private planDam(def: PlaceableDefinition, form: PlacementForm, req: PlacementRequest): PlanOutcome {
    const field = this.d.editor.waterField;
    if (field === null) return fail('no_room', 'the water has not been worked out yet');
    let where: { line?: Point[]; at?: Point };
    if (form === 'from_to') {
      if (req.from === undefined || req.to === undefined) return fail('bad_request', 'a route needs both "from" and "to"');
      const from = this.resolve(req.from);
      const to = this.resolve(req.to);
      if (typeof from === 'string') return fail('bad_request', from);
      if (typeof to === 'string') return fail('bad_request', to);
      if (!Number.isInteger(from.x) || !Number.isInteger(from.y) || !Number.isInteger(to.x) || !Number.isInteger(to.y)) return fail('bad_request', 'a dam runs from tile to tile');
      if (from.x !== to.x && from.y !== to.y) return fail('bad_request', DAM_NOT_STRAIGHT);
      where = { line: straightTiles(from, to) };
    } else {
      const at = req.at;
      if (at === undefined || !Number.isInteger(at.x) || !Number.isInteger(at.y)) return fail('bad_request', 'say where with "at" a tile');
      where = { at };
    }
    const draft = planDam(
      this.d.grid,
      field,
      def.id,
      where,
      (x, y, absorbed) => this.damBlocked(x, y, req.source, absorbed),
      (x, y) => this.damDrown(x, y, req.source),
      (x, y) => this.damTree(x, y),
      (raised) => this.d.editor.previewWater(new Map(), raised),
    );
    if (!draft.ok) return draft;
    const finished = this.finish(def, form, draft.pieces, '', draft.advice);
    // tileKinds is the feature the ghost draws. Both dams become the one dam kind.
    return { ok: true, plan: { ...finished, summary: draft.summary, tileKinds: finished.tiles.map(() => 'dam') } };
  }

  /** A built thing, a road, a farm plot or protected ground: the dam line may not pass through it. */
  private damBlocked(x: number, y: number, source: PlacementSource, absorbed: boolean): DamObjection | null {
    const g = this.d.grid;
    const where = formatPoint({ x, y });
    const feature = g.featureAt(x, y);
    if (feature !== undefined) {
      const kind = this.d.kinds.features.get(feature.kind);
      const built = kind !== undefined && (hasTag(kind, 'built') || hasTag(kind, 'site') || hasTag(kind, 'crop') || kind.emitsWater || kind.blocksWater || kind.crossesWater === true);
      if (built && !absorbed) return { code: 'no_room', reason: `the line would pass through something built (a ${kind?.label ?? feature.kind} at ${where})` };
    }
    const ground = g.groundAt(x, y);
    if (ground === 'road') return { code: 'no_room', reason: `the line would pass through something built (a road at ${where})` };
    if (this.d.kinds.ground.get(ground)?.farmland === true) return { code: 'no_room', reason: `the line would pass through something built (a farm plot at ${where})` };
    const why = this.d.protection.reasonIfProtected(x, y, source);
    if (why !== null) return { code: 'protected', reason: why };
    return null;
  }

  /** What the new lake must not cover. Wild trees are not in this list; they are lost when it fills. */
  private damDrown(x: number, y: number, source: PlacementSource): DamObjection | null {
    const g = this.d.grid;
    const where = formatPoint({ x, y });
    const feature = g.featureAt(x, y);
    if (feature !== undefined) {
      const kind = this.d.kinds.features.get(feature.kind);
      // Any tile of a building counts, not only its anchor: a corner under the lake drowns the whole thing.
      if (kind !== undefined && (hasTag(kind, 'building') || hasTag(kind, 'home') || hasTag(kind, 'built') || hasTag(kind, 'crop'))) {
        return { code: 'no_room', reason: `it would drown a ${kind.label} at ${formatPoint(feature)}` };
      }
      if (feature.placedBy === 'user') return { code: 'protected', reason: `it would drown the ${kind?.label ?? feature.kind} at ${where}, which the user placed` };
    }
    if (g.groundAt(x, y) === 'road') return { code: 'no_room', reason: `it would drown a road at ${where}` };
    if (this.d.kinds.ground.get(g.groundAt(x, y))?.farmland === true) return { code: 'no_room', reason: `it would drown a farm plot at ${where}` };
    for (const villager of this.d.villagers.values()) {
      if (villager.x === x && villager.y === y) return { code: 'no_room', reason: `it would drown the tile ${villager.name} stands on at ${where}` };
    }
    // Ground the user merely touched does not stop the user's own dam: they see the lake before they agree to it.
    if (source !== 'user' && g.isUserTile(x, y)) return { code: 'protected', reason: `it would drown tile ${where}, which the user shaped` };
    const zone = this.d.protection.zoneAt(x, y);
    if (zone !== undefined) return { code: 'protected', reason: `it would drown tile ${where} inside the protected zone "${zone.label}"` };
    return null;
  }

  private damTree(x: number, y: number): boolean {
    const feature = this.d.grid.featureAt(x, y);
    if (feature === undefined || feature.x !== x || feature.y !== y) return false;
    const kind = this.d.kinds.features.get(feature.kind);
    return kind !== undefined && hasTag(kind, 'tree');
  }

  private dispatch(def: PlaceableDefinition, form: PlacementForm, req: PlacementRequest): Pieces {
    if (form === 'from_to') {
      if (req.from === undefined || req.to === undefined) return fail('bad_request', 'a route needs both "from" and "to"');
      return this.line(def, req.from, req.to, req.source);
    }
    if (form === 'around') return this.perimeter(def, req.around as string | Rect, req.source);
    const ref = form === 'at' ? (req.at as Point) : this.resolve(req.near as PlaceRef);
    if (typeof ref === 'string') return fail('bad_request', ref);
    if (!this.d.grid.inBounds(ref.x, ref.y) || !Number.isInteger(ref.x) || !Number.isInteger(ref.y)) return fail('bad_request', `tile ${ref.x},${ref.y} is off the map`);
    if ('animal' in def.becomes) return this.animal(def, def.becomes.animal, ref, form === 'at');
    if (def.shapes.includes('on_water')) {
      const crosses = 'feature' in def.becomes && this.d.kinds.features.get(def.becomes.feature)?.crossesWater === true;
      return crosses ? this.bridge(def, ref, form === 'at', req.source) : this.onWater(def, ref, form === 'at', req.source);
    }
    if (def.shapes.includes('line')) return this.single(def, ref, req.source, { w: 1, h: 1 }, true);
    if (def.shapes.includes('rectangle')) {
      const size = req.size ?? def.footprint;
      if (!Number.isInteger(size.w) || !Number.isInteger(size.h) || size.w < 2 || size.h < 2 || size.w > 8 || size.h > 8) return fail('bad_request', 'a plot is 2 to 8 tiles each way');
      return this.single(def, ref, req.source, size, form === 'at');
    }
    return this.single(def, ref, req.source, def.footprint, form === 'at');
  }

  // ---- Places -------------------------------------------------------------------------------

  private resolve(ref: PlaceRef): Point | string {
    if (typeof ref !== 'string') return ref;
    if (ref === VILLAGE_CENTRE_REF) return this.d.start;
    const landmark = this.d.landmarks.get(ref);
    if (landmark !== undefined) return landmark.center;
    const v = this.d.villagers.get(ref);
    if (v !== undefined) return v.position;
    return `there is no place or villager called "${ref}"`;
  }

  /** Tiles that the village can walk to now, from one seed (a villager, else the start). */
  private reach(): { seed: number; tiles: Uint8Array } {
    const g = this.d.grid;
    let seed = -1;
    for (const v of this.d.villagers.values()) {
      if (this.d.walk.isWalkable(v.x, v.y)) {
        seed = g.index(v.x, v.y);
        break;
      }
    }
    if (seed < 0) seed = g.index(this.d.start.x, this.d.start.y);
    return { seed, tiles: this.flood(seed, new Set()) };
  }

  private flood(seed: number, blocked: ReadonlySet<number>): Uint8Array {
    const g = this.d.grid;
    const seen = new Uint8Array(g.size);
    if (seed < 0 || blocked.has(seed)) return seen;
    seen[seed] = 1;
    const queue = [seed];
    for (let q = 0; q < queue.length; q++) {
      const { x, y } = g.pointOf(queue[q] as number);
      for (const o of ORTHOGONAL) {
        const nx = x + o.dx;
        const ny = y + o.dy;
        if (!this.d.walk.isWalkable(nx, ny)) continue;
        const ni = g.index(nx, ny);
        if (seen[ni] === 1 || blocked.has(ni)) continue;
        seen[ni] = 1;
        queue.push(ni);
      }
    }
    return seen;
  }

  /** Someone standing on what will be blocked steps aside; count from another reachable tile then. */
  private seedOutside(before: { seed: number; tiles: Uint8Array }, blocked: ReadonlySet<number>): number {
    return blocked.has(before.seed) ? before.tiles.findIndex((v, i) => v === 1 && !blocked.has(i)) : before.seed;
  }

  /** Tiles that were reachable before but would not be with `blocked` closed. */
  private lostWith(blocked: ReadonlySet<number>, before: { seed: number; tiles: Uint8Array }): number[] {
    const seed = this.seedOutside(before, blocked);
    if (seed < 0) return [];
    const after = this.flood(seed, blocked);
    const lost: number[] = [];
    before.tiles.forEach((v, i) => {
      if (v === 1 && after[i] === 0 && !blocked.has(i)) lost.push(i);
    });
    return lost;
  }

  // ---- One footprint ------------------------------------------------------------------------

  /** Why tile i cannot hold a new piece of `def`, or null. */
  private whyNotOpen(i: number, def: PlaceableDefinition, source: PlacementSource): string | null {
    const g = this.d.grid;
    const { x, y } = g.pointOf(i);
    const where = formatPoint({ x, y });
    if (g.waterAtIndex(i) > 0) return `${where} is under water`;
    const f = g.featureAtIndex(i);
    if (f !== undefined) {
      const kind = this.d.kinds.features.get(f.kind);
      // A piece that stands on a field takes the place of the crop on that one tile.
      const fieldCrop = def.standsOnField === true && kind !== undefined && hasTag(kind, 'crop');
      const clearable = fieldCrop || (kind !== undefined && isClearable(kind) && (f.placedBy !== 'user' || source === 'user'));
      if (!clearable) return `${where} holds a ${kind?.label ?? f.kind}`;
    }
    const why = this.d.protection.reasonIfProtected(x, y, source);
    if (why !== null) return why;
    const ground = this.d.kinds.ground.get(g.groundAt(x, y));
    if ('ground' in def.becomes) {
      if (g.groundAt(x, y) === def.becomes.ground) return `${where} is already ${ground?.label ?? def.becomes.ground}`;
      if (def.shapes.includes('rectangle') && ground?.fertile !== true) return `nothing grows on the ${ground?.label ?? 'ground'} at ${where}`;
    } else if (g.groundAt(x, y) === 'road' || (ground?.farmland === true && def.standsOnField !== true)) {
      return `${where} is ${ground?.label ?? 'kept clear'}; build beside it`;
    }
    return null;
  }

  private single(def: PlaceableDefinition, ref: Point, source: PlacementSource, size: { w: number; h: number }, exact: boolean): Pieces {
    const g = this.d.grid;
    const blocks = 'feature' in def.becomes && this.d.kinds.features.get(def.becomes.feature)?.blocksMovement === true;
    const reach = this.reach();
    const candidates: Point[] = [];
    const centerX = (size.w - 1) / 2;
    const centerY = (size.h - 1) / 2;
    const distanceSquared = (p: Point): number => (p.x + centerX - ref.x) ** 2 + (p.y + centerY - ref.y) ** 2;
    if (exact) candidates.push(ref);
    else {
      for (let dy = -NEAR_RADIUS; dy <= NEAR_RADIUS; dy++) for (let dx = -NEAR_RADIUS; dx <= NEAR_RADIUS; dx++) candidates.push({ x: ref.x + dx - Math.floor(centerX), y: ref.y + dy - Math.floor(centerY) });
      candidates.sort((a, b) => distanceSquared(a) - distanceSquared(b) || a.y - b.y || a.x - b.x);
    }
    const view = sitingView(g, this.d.kinds);
    let firstWhy: string | null = null;
    let best: { score: number; footprint: PlannedPiece; advice: readonly string[] } | undefined;
    for (const c of candidates) {
      const distanceCost = Math.sqrt(distanceSquared(c)) * 0.5;
      if (best && distanceCost > best.score) break;
      if (!g.inBounds(c.x, c.y) || !g.inBounds(c.x + size.w - 1, c.y + size.h - 1)) {
        firstWhy ??= `a ${size.w} by ${size.h} footprint at ${formatPoint(c)} runs off the map`;
        continue;
      }
      const tiles: number[] = [];
      let why: string | null = null;
      for (let dy = 0; dy < size.h && why === null; dy++) {
        for (let dx = 0; dx < size.w && why === null; dx++) {
          const i = g.index(c.x + dx, c.y + dy);
          why = this.whyNotOpen(i, def, source);
          tiles.push(i);
        }
      }
      if (why !== null) {
        firstWhy ??= why;
        continue;
      }
      const footprint = { ...c, ...size, placeable: def.id };
      const report = assessSiting(view, def.siting, footprint);
      const broken = report.broken[0];
      if (broken !== undefined) {
        const sentence = sitingSentence(def.title, broken);
        firstWhy ??= exact ? sentence : sentence.charAt(0).toLowerCase() + sentence.slice(1, -1);
        continue;
      }
      const score = distanceCost + report.penalty;
      if (best && score >= best.score) continue;
      const set = new Set(tiles);
      // Builders need somewhere reachable to stand beside it.
      if (!this.ring(c, size).some((i) => reach.tiles[i] === 1 && !set.has(i))) {
        firstWhy ??= `nobody can reach ${formatPoint(c)} to build there`;
        continue;
      }
      if (blocks && this.lostWith(set, reach).length > 0) {
        firstWhy ??= `a ${def.title.toLowerCase()} at ${formatPoint(c)} would cut off part of the village`;
        continue;
      }
      best = { score, footprint, advice: report.unmet.map((requirement) => sitingSentence(def.title, requirement)) };
    }
    if (best) return { ok: true, pieces: [best.footprint], note: '', advice: best.advice };
    if (exact) return fail('no_room', firstWhy ?? 'that spot does not fit');
    return fail('no_room', `no free spot for a ${size.w} by ${size.h} ${def.title.toLowerCase()} within ${NEAR_RADIUS} tiles of ${formatPoint(ref)}${firstWhy === null ? '' : ` (e.g. ${firstWhy})`}`);
  }

  private ring(c: Point, size: { w: number; h: number }): number[] {
    const g = this.d.grid;
    const out: number[] = [];
    for (let y = c.y - 1; y <= c.y + size.h; y++) {
      for (let x = c.x - 1; x <= c.x + size.w; x++) {
        const inside = x >= c.x && x < c.x + size.w && y >= c.y && y < c.y + size.h;
        if (!inside && g.inBounds(x, y)) out.push(g.index(x, y));
      }
    }
    return out;
  }

  // ---- Water --------------------------------------------------------------------------------

  /** A bridge on the narrowest straight crossing through or near the place. */
  private bridge(def: PlaceableDefinition, ref: Point, exact: boolean, source: PlacementSource): Pieces {
    const g = this.d.grid;
    // A bridge crosses water; on dry ground there is nothing to cross, not even a one-tile piece.
    if (exact && g.waterAt(ref.x, ref.y) === 0) return fail('no_room', this.noWater(def, ref));
    const reach = this.reach();
    const starts: Point[] = [];
    if (exact) starts.push(ref);
    else {
      for (let dy = -NEAR_RADIUS; dy <= NEAR_RADIUS; dy++) for (let dx = -NEAR_RADIUS; dx <= NEAR_RADIUS; dx++) if (g.inBounds(ref.x + dx, ref.y + dy) && g.waterAt(ref.x + dx, ref.y + dy) > 0) starts.push({ x: ref.x + dx, y: ref.y + dy });
    }
    let best: { tiles: number[]; score: number } | null = null;
    let why: string | null = null;
    for (const s of starts) {
      for (const axis of [{ dx: 1, dy: 0 }, { dx: 0, dy: 1 }]) {
        const span = this.span(s, axis, reach.tiles, source);
        if (typeof span === 'string') {
          why ??= span;
          continue;
        }
        const d = Math.max(Math.abs(s.x - ref.x), Math.abs(s.y - ref.y));
        const score = span.length * 4 + d;
        if (best === null || score < best.score) best = { tiles: span, score };
      }
    }
    if (best === null) return fail('no_room', why ?? `no water narrow enough to bridge (${MAX_SPAN} tiles or less) near ${formatPoint(ref)}`);
    return { ok: true, pieces: best.tiles.map((i) => ({ ...g.pointOf(i), w: 1, h: 1, placeable: def.id })), note: `${best.tiles.length}-tile span` };
  }

  /** The water run through `s` along an axis, if both banks are land and one is reachable. */
  private span(s: Point, axis: { dx: number; dy: number }, reach: Uint8Array, source: PlacementSource): number[] | string {
    const g = this.d.grid;
    const tiles: number[] = [];
    const walkOut = (sign: number): Point | null => {
      let x = s.x;
      let y = s.y;
      for (;;) {
        x += axis.dx * sign;
        y += axis.dy * sign;
        if (!g.inBounds(x, y)) return null;
        if (g.waterAt(x, y) === 0) return { x, y };
      }
    };
    const a = walkOut(-1);
    const b = walkOut(1);
    if (a === null || b === null) return `the water at ${formatPoint(s)} runs off the map that way`;
    for (let x = a.x + axis.dx, y = a.y + axis.dy; x !== b.x || y !== b.y; x += axis.dx, y += axis.dy) tiles.push(g.index(x, y));
    if (tiles.length > MAX_SPAN) return `the water at ${formatPoint(s)} is ${tiles.length} tiles across, more than a bridge spans (${MAX_SPAN})`;
    for (const i of tiles) {
      const f = g.featureAtIndex(i);
      const p = g.pointOf(i);
      if (f !== undefined) return `${formatPoint(p)} already holds a ${f.kind.replace(/_/g, ' ')}`;
      const why = this.d.protection.reasonIfProtected(p.x, p.y, source);
      if (why !== null) return why;
    }
    if (!this.d.walk.isWalkable(a.x, a.y) || !this.d.walk.isWalkable(b.x, b.y)) return `a bank by ${formatPoint(s)} is blocked`;
    if (reach[g.index(a.x, a.y)] !== 1 && reach[g.index(b.x, b.y)] !== 1) return `neither bank by ${formatPoint(s)} can be reached`;
    return tiles;
  }

  /**
   * Something that stands on water: a dam on one running tile, a rowboat on two. The given tile, or
   * the nearest water that fits and can be reached. Every tile it covers must hold water.
   */
  private onWater(def: PlaceableDefinition, ref: Point, exact: boolean, source: PlacementSource): Pieces {
    const g = this.d.grid;
    const reach = this.reach();
    const size = def.footprint;
    const candidates: Point[] = [];
    if (exact) candidates.push(ref);
    else {
      for (let dy = -NEAR_RADIUS; dy <= NEAR_RADIUS; dy++) for (let dx = -NEAR_RADIUS; dx <= NEAR_RADIUS; dx++) candidates.push({ x: ref.x + dx, y: ref.y + dy });
      const cx = (size.w - 1) / 2;
      const cy = (size.h - 1) / 2;
      candidates.sort((a, b) => Math.hypot(a.x + cx - ref.x, a.y + cy - ref.y) - Math.hypot(b.x + cx - ref.x, b.y + cy - ref.y) || a.y - b.y || a.x - b.x);
    }
    let firstWhy: string | null = null;
    for (const c of candidates) {
      if (!g.inBounds(c.x, c.y)) continue;
      const where = formatPoint(c);
      if (!g.inBounds(c.x + size.w - 1, c.y + size.h - 1)) {
        if (exact) firstWhy ??= `a ${size.w} by ${size.h} ${def.title.toLowerCase()} at ${where} runs off the map`;
        continue;
      }
      const tiles = footprintTiles({ x: c.x, y: c.y, w: size.w, h: size.h }, g.width);
      const dry = tiles.find((i) => g.waterAtIndex(i) === 0);
      const set = new Set(tiles);
      const why =
        dry !== undefined
          ? this.noWater(def, g.pointOf(dry))
          : (() => {
              for (const i of tiles) {
                const q = g.pointOf(i);
                if (g.featureAtIndex(i) !== undefined) return `${formatPoint(q)} is already occupied`;
                const blocked = this.d.protection.reasonIfProtected(q.x, q.y, source);
                if (blocked !== null) return blocked;
              }
              if (!this.ring(c, size).some((i) => reach.tiles[i] === 1 && !set.has(i))) return `nobody can reach ${where}`;
              return this.waterSpares(def, tiles, source);
            })();
      if (why === null) return { ok: true, pieces: [{ x: c.x, y: c.y, w: size.w, h: size.h, placeable: def.id }], note: '' };
      if (exact || g.waterAt(c.x, c.y) > 0) firstWhy ??= why;
    }
    return fail('no_room', firstWhy ?? `no water near ${formatPoint(ref)}`);
  }

  private noWater(def: PlaceableDefinition, at: Point): string {
    const kind = 'feature' in def.becomes ? this.d.kinds.features.get(def.becomes.feature) : undefined;
    const verb = kind?.crossesWater === true ? 'cross' : kind?.blocksWater === true ? 'block' : 'float on';
    return `There is no water at ${formatPoint(at)} for a ${def.title.toLowerCase()} to ${verb}.`;
  }

  /** An animal: the given tile if it can stand there, else the nearest tile it can (a swimmer's nearest water first). */
  private animal(def: PlaceableDefinition, speciesId: string, ref: Point, exact: boolean): Pieces {
    const animals = this.d.animals;
    const name = def.title.toLowerCase();
    if (animals.count >= MAX_ANIMALS) return fail('too_many', `The village already has ${MAX_ANIMALS} animals, the most it can hold; remove one before adding another ${name}.`);
    const piece = (at: Point): Pieces => ({ ok: true, pieces: [{ x: at.x, y: at.y, w: 1, h: 1, placeable: def.id }], note: '' });
    if (exact) {
      const why = animals.whyNotStand(speciesId, ref.x, ref.y);
      return why === null ? piece(ref) : fail('no_room', `A ${name} cannot stand at ${formatPoint(ref)}: ${why}.`);
    }
    const g = this.d.grid;
    const spots: Point[] = [];
    for (let dy = -NEAR_RADIUS; dy <= NEAR_RADIUS; dy++) {
      for (let dx = -NEAR_RADIUS; dx <= NEAR_RADIUS; dx++) if (animals.canStand(speciesId, ref.x + dx, ref.y + dy)) spots.push({ x: ref.x + dx, y: ref.y + dy });
    }
    spots.sort((a, b) => (a.x - ref.x) ** 2 + (a.y - ref.y) ** 2 - ((b.x - ref.x) ** 2 + (b.y - ref.y) ** 2) || a.y - b.y || a.x - b.x);
    const swims = animals.species(speciesId)?.swims === true;
    const pick = (swims ? spots.find((p) => g.waterAt(p.x, p.y) > 0) : undefined) ?? spots[0];
    return pick === undefined ? fail('no_room', `no spot for a ${name} within ${NEAR_RADIUS} tiles of ${formatPoint(ref)}`) : piece(pick);
  }

  /** A dam moves water far away; refuse if that would reach anything the user protected. */
  private waterSpares(def: PlaceableDefinition, at: readonly number[], source: PlacementSource): string | null {
    if (source === 'user' || !('feature' in def.becomes) || this.d.kinds.features.get(def.becomes.feature)?.blocksWater !== true) return null;
    const g = this.d.grid;
    const kindId = def.becomes.feature;
    const preview = this.d.editor.previewWater(new Map(at.map((i) => [i, kindId] as const)));
    const now = g.waterArray();
    for (let i = 0; i < g.size; i++) {
      if (preview.depth[i] === now[i]) continue;
      const q = g.pointOf(i);
      const why = this.d.protection.reasonIfProtected(q.x, q.y, source);
      if (why !== null) return `it would change the water at ${formatPoint(q)}, and ${why}`;
    }
    return null;
  }

  // ---- Lines --------------------------------------------------------------------------------

  private line(def: PlaceableDefinition, fromRef: PlaceRef, toRef: PlaceRef, source: PlacementSource): Pieces {
    const from = this.resolve(fromRef);
    const to = this.resolve(toRef);
    if (typeof from === 'string') return fail('bad_request', from);
    if (typeof to === 'string') return fail('bad_request', to);
    const isRoad = 'ground' in def.becomes;
    const step = (i: number): { cost: number; piece: string | null } | null => this.lineStep(def, i, source, isRoad);
    const a = this.endpoint(from, step);
    const b = this.endpoint(to, step);
    if (a === null || b === null) return fail('no_room', `no open ground to start or end the ${def.title.toLowerCase()} at ${formatPoint(a === null ? from : to)}`);
    const route = this.route(a, b, step, isRoad);
    if (route === null) return fail('unreachable', `no route for a ${def.title.toLowerCase()} from ${formatPoint(from)} to ${formatPoint(to)}`);
    if (route.length > MAX_LINE) return fail('too_big', `that ${def.title.toLowerCase()} would be ${route.length} tiles long; the most is ${MAX_LINE}`);
    const pieces: PlannedPiece[] = [];
    let run = 0;
    for (const i of route) {
      const piece = step(i)?.piece ?? null;
      run = piece === 'bridge' ? run + 1 : 0;
      if (run > MAX_SPAN) return fail('no_room', `the route crosses water wider than a bridge spans near ${formatPoint(this.d.grid.pointOf(i))}`);
      if (piece !== null) pieces.push({ ...this.d.grid.pointOf(i), w: 1, h: 1, placeable: piece });
    }
    if (pieces.length === 0) return fail('no_room', `there is already a ${def.title.toLowerCase()} all the way`);
    if (isRoad) {
      const bridges = pieces.filter((p) => p.placeable === 'bridge').length;
      return { ok: true, pieces, note: `${pieces.length - bridges} tiles${bridges > 0 ? ` with ${bridges} bridge tile${bridges === 1 ? '' : 's'}` : ''}` };
    }
    return this.withGates(def, pieces, false);
  }

  /** Cost and resulting piece of a route step, or null where a line may not go. */
  private lineStep(def: PlaceableDefinition, i: number, source: PlacementSource, isRoad: boolean): { cost: number; piece: string | null } | null {
    const g = this.d.grid;
    const { x, y } = g.pointOf(i);
    const f = g.featureAtIndex(i);
    const kind = f === undefined ? undefined : this.d.kinds.features.get(f.kind);
    const ground = g.groundAt(x, y);
    const isRoadTile = ground === 'road';
    if (kind !== undefined) {
      // Existing crossings and the same kind of line are passed over without building anything.
      if (isRoad && (kind.crossesWater === true || hasTag(kind, 'crossing') || kind.blocksWater)) return { cost: 0.3, piece: null };
      if (!isRoad && 'feature' in def.becomes && (kind.id === def.becomes.feature || kind.id === 'gate')) return { cost: 0.3, piece: null };
      const clearable = isClearable(kind) || (isRoad && isRoadClearable(kind));
      if (!(clearable && (f?.placedBy !== 'user' || source === 'user'))) return null;
    }
    const protectedWhy = this.d.protection.reasonIfProtected(x, y, source);
    const clearingCost = kind === undefined ? 0 : 1.5;
    if (g.waterAtIndex(i) > 0) {
      if (!isRoad || protectedWhy !== null) return null;
      return { cost: (g.waterAtIndex(i) >= 2 ? 9 : 5) + clearingCost, piece: 'bridge' };
    }
    if (isRoad) {
      if (isRoadTile) return { cost: 0.3, piece: null };
      if (protectedWhy !== null || this.d.kinds.ground.get(ground)?.farmland === true) return null;
      return { cost: 1 + clearingCost, piece: def.id };
    }
    if (protectedWhy !== null) return null;
    // A wall meeting a road gets a gate there rather than cutting the road.
    return { cost: 1, piece: isRoadTile ? 'gate' : def.id };
  }

  /** The tile nearest `p` where a line may start or end. */
  private endpoint(p: Point, step: (i: number) => { cost: number; piece: string | null } | null): Point | null {
    const g = this.d.grid;
    for (let r = 0; r <= 6; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = p.x + dx;
          const y = p.y + dy;
          if (!g.inBounds(x, y) || g.waterAt(x, y) > 0) continue;
          if (step(g.index(x, y)) !== null) return { x, y };
        }
      }
    }
    return null;
  }

  /** Cheapest orthogonal route (lines look right with straight steps), A* by Manhattan distance. */
  private route(a: Point, b: Point, step: (i: number) => { cost: number; piece: string | null } | null, isRoad: boolean): number[] | null {
    const g = this.d.grid;
    // Road costs depend on how a tile was entered. The start has no incoming direction.
    const directions = isRoad ? ORTHOGONAL.length : 1;
    const startTile = g.index(a.x, a.y);
    const goal = g.index(b.x, b.y);
    const start = g.size * directions;
    const cost = new Float64Array(start + 1).fill(Infinity);
    const prev = new Int32Array(start + 1).fill(-1);
    const tileOf = (state: number): number => state === start ? startTile : Math.floor(state / directions);
    const heap = new MinHeap();
    cost[start] = 0;
    heap.push(start, 0);
    const h = (i: number): number => {
      const p = g.pointOf(i);
      return (Math.abs(p.x - b.x) + Math.abs(p.y - b.y)) * 0.3;
    };
    for (let current = heap.pop(); current !== undefined; current = heap.pop()) {
      const tile = tileOf(current);
      if (tile === goal) {
        const out: number[] = [];
        for (let state = current; state !== -1; state = prev[state] as number) out.push(tileOf(state));
        return out.reverse();
      }
      const p = g.pointOf(tile);
      for (const [direction, o] of ORTHOGONAL.entries()) {
        const nx = p.x + o.dx;
        const ny = p.y + o.dy;
        if (!g.inBounds(nx, ny)) continue;
        const ni = g.index(nx, ny);
        const s = step(ni);
        if (s === null) continue;
        const next = ni * directions + (isRoad ? direction : 0);
        const turn = isRoad && current !== start && current % directions !== direction ? 2 : 0;
        const parallel = isRoad && s.piece !== null ? this.parallelRoadCost(nx, ny, o.dx, o.dy) : 0;
        const nextCost = (cost[current] as number) + s.cost + turn + parallel;
        if (nextCost < (cost[next] as number)) {
          cost[next] = nextCost;
          prev[next] = current;
          heap.push(next, nextCost + h(ni));
        }
      }
    }
    return null;
  }

  /** Joining an existing road head-on is free; running alongside costs six steps. */
  private parallelRoadCost(x: number, y: number, dx: number, dy: number): number {
    const g = this.d.grid;
    if (isRoadOrBridge(g, x + dx, y + dy) || isRoadOrBridge(g, x - dx, y - dy)) return 0;
    for (const side of [-2, -1, 1, 2]) {
      if (isRoadOrBridge(g, x + side * dy, y + side * dx)) return 6;
    }
    return 0;
  }

  // ---- Perimeters ---------------------------------------------------------------------------

  private perimeter(def: PlaceableDefinition, around: string | Rect, source: PlacementSource): Pieces {
    const g = this.d.grid;
    let area: Rect;
    if (typeof around === 'string') {
      const landmark = this.d.landmarks.get(around);
      if (landmark === undefined) return fail('bad_request', `there is no place called "${around}" to put a ${def.title.toLowerCase()} around`);
      area = landmark.bounds;
    } else {
      area = normalizeRect(around);
    }
    const r = { x0: area.x0 - 1, y0: area.y0 - 1, x1: area.x1 + 1, y1: area.y1 + 1 };
    const ring: Point[] = [];
    for (let x = r.x0; x <= r.x1; x++) ring.push({ x, y: r.y0 });
    for (let y = r.y0 + 1; y <= r.y1; y++) ring.push({ x: r.x1, y });
    for (let x = r.x1 - 1; x >= r.x0; x--) ring.push({ x, y: r.y1 });
    for (let y = r.y1 - 1; y > r.y0; y--) ring.push({ x: r.x0, y });
    if (ring.length > MAX_RING) return fail('too_big', `the ring around that place would be ${ring.length} tiles; the most is ${MAX_RING}. Choose a smaller place`);
    // A ring may cross a road (it gets a gate there) but must not run along one: that would be a row of gates.
    const onRoad = ring.map((p) => g.inBounds(p.x, p.y) && g.groundAt(p.x, p.y) === 'road');
    const along = ring.find((_, i) => onRoad[i] === true && onRoad[(i + 1) % ring.length] === true);
    if (along !== undefined) return fail('no_room', `a ${def.title.toLowerCase()} there would run along the road at ${formatPoint(along)}; leave a tile between them`);
    // A ring must not cross the row in front of a building's door: nobody could reach the steps.
    const view = sitingView(g, this.d.kinds);
    const doorstep = ring.find((p) => g.inBounds(p.x, p.y) && isOnDoorstep(view, null, p.x, p.y));
    if (doorstep !== undefined) {
      const building = g.featureAt(doorstep.x, doorstep.y - 1);
      const label = building === undefined ? 'building' : (this.d.kinds.features.get(building.kind)?.label ?? building.kind);
      return fail('no_room', `a ${def.title.toLowerCase()} there would run across the doorstep of the ${label} at ${formatPoint(doorstep)}; leave it clear`);
    }
    const pieces: PlannedPiece[] = [];
    let crossing = false;
    for (const p of ring) {
      if (!g.inBounds(p.x, p.y)) continue;
      const i = g.index(p.x, p.y);
      const f = g.featureAtIndex(i);
      const kind = f === undefined ? undefined : this.d.kinds.features.get(f.kind);
      if (kind !== undefined && (kind.crossesWater === true || hasTag(kind, 'crossing'))) crossing = true;
      const step = this.lineStep(def, i, source, false);
      // Water, obstacles and the user's things are left as they are: they already stop walkers or must not be touched.
      if (step === null || step.piece === null) continue;
      if (kind !== undefined && kind.blocksMovement) continue;
      pieces.push({ x: p.x, y: p.y, w: 1, h: 1, placeable: step.piece });
    }
    if (pieces.length === 0) return fail('no_room', `there is nowhere free to build a ${def.title.toLowerCase()} around that place`);
    if (!crossing && !pieces.some((p) => p.placeable === 'gate')) {
      // A gate on a straight side facing the village, so the way in is short.
      const town = this.d.villagers.values().next().value?.position ?? this.d.start;
      const sides = pieces.filter((p) => !((p.x === r.x0 || p.x === r.x1) && (p.y === r.y0 || p.y === r.y1)));
      const pick = [...(sides.length > 0 ? sides : pieces)].sort((a, b) => Math.abs(a.x - town.x) + Math.abs(a.y - town.y) - (Math.abs(b.x - town.x) + Math.abs(b.y - town.y)) || a.y - b.y || a.x - b.x)[0];
      if (pick !== undefined) pieces[pieces.indexOf(pick)] = { ...pick, placeable: 'gate' };
    }
    return this.withGates(def, pieces, true);
  }

  /**
   * Turns wall pieces into gates until nothing the village can reach now would be cut off. Gives
   * up (and refuses the placement) if no single piece can reconnect a pocket.
   */
  private withGates(def: PlaceableDefinition, pieces: PlannedPiece[], ring: boolean): Pieces {
    const g = this.d.grid;
    const reach = this.reach();
    const out = [...pieces];
    for (let round = 0; round < MAX_GATE_ROUNDS; round++) {
      const blocked = new Set(out.filter((p) => p.placeable !== 'gate').map((p) => g.index(p.x, p.y)));
      const lost = new Set(this.lostWith(blocked, reach));
      if (lost.size === 0) {
        const gates = out.filter((p) => p.placeable === 'gate').length;
        return { ok: true, pieces: out, note: `${out.length - gates} tiles${ring ? ' around' : ''}${gates > 0 ? ` with ${gates} gate${gates === 1 ? '' : 's'}` : ''}` };
      }
      const after = this.flood(this.seedOutside(reach, blocked), blocked);
      const k = out.findIndex((p) => {
        if (p.placeable === 'gate') return false;
        const near = ORTHOGONAL.map((o) => (g.inBounds(p.x + o.dx, p.y + o.dy) ? g.index(p.x + o.dx, p.y + o.dy) : -1));
        return near.some((n) => n >= 0 && lost.has(n)) && near.some((n) => n >= 0 && after[n] === 1);
      });
      if (k < 0) return fail('would_enclose', `a ${def.title.toLowerCase()} there would seal part of the village off and no gate can fix it`);
      out[k] = { ...(out[k] as PlannedPiece), placeable: 'gate' };
    }
    return fail('would_enclose', `a ${def.title.toLowerCase()} there would need too many gates to keep the village connected`);
  }

  // ---- Totals -------------------------------------------------------------------------------

  private finish(def: PlaceableDefinition, form: PlacementForm, pieces: readonly PlannedPiece[], note: string, advice: readonly string[] = []): PlacementPlan {
    const cost: Record<string, number> = {};
    let workMs = 0;
    const tiles: Point[] = [];
    const tileKinds: string[] = [];
    for (const p of pieces) {
      const pd = this.d.catalog.get(p.placeable) ?? def;
      if (!p.absorbed) {
        for (const [item, n] of Object.entries(pd.cost)) cost[item] = (cost[item] ?? 0) + n;
        workMs += pd.workMs;
      }
      for (let dy = 0; dy < p.h; dy++) {
        for (let dx = 0; dx < p.w; dx++) {
          tiles.push({ x: p.x + dx, y: p.y + dy });
          tileKinds.push(p.placeable);
        }
      }
    }
    const costText = Object.keys(cost).length === 0 ? 'no materials' : Object.entries(cost).map(([k, n]) => `${n} ${k}`).join(', ');
    const first = pieces[0];
    const where = first === undefined ? '' : ` at ${formatPoint(first)}`;
    const size = 'feature' in def.becomes ? footprintOf(this.d.kinds.features.get(def.becomes.feature)) : null;
    const shape = note !== '' ? ` (${note})` : size !== null && (size.w > 1 || size.h > 1) ? ` (${size.w} by ${size.h})` : '';
    const summary = def.instant ? `a ${def.title.toLowerCase()}${shape}${where}; appears at once` : `a ${def.title.toLowerCase()}${shape}${where}; needs ${costText} and about ${Math.round(workMs / 1000)} s of work`;
    return { placeable: def.id, form, pieces, tiles, tileKinds, cost, workMs, summary, advice };
  }
}

/**
 * Low natural clutter that building simply clears: flowers, pebbles, stumps, saplings. Never
 * anything that blocks walking (that needs chopping or quarrying first) and never crops.
 */
function isClearable(kind: FeatureKind): boolean {
  if (kind.blocksMovement || kind.blocksWater || kind.emitsWater || kind.crossesWater === true || hasTag(kind, 'crop') || hasTag(kind, 'site')) return false;
  return hasTag(kind, 'decoration') || hasTag(kind, 'stump') || hasTag(kind, 'plant');
}

/** Roads can also cut through natural trees, bushes and rocks. */
function isRoadClearable(kind: FeatureKind): boolean {
  return !hasTag(kind, 'built') && (hasTag(kind, 'tree') || hasTag(kind, 'bush') || hasTag(kind, 'rock'));
}

type Pieces = { readonly ok: true; readonly pieces: PlannedPiece[]; readonly note: string; readonly advice?: readonly string[] } | { readonly ok: false; readonly code: PlacementRejection; readonly reason: string };

/** Every tile from `from` to `to` inclusive. They share a row or a column. */
function straightTiles(from: Point, to: Point): Point[] {
  const tiles: Point[] = [];
  const dx = Math.sign(to.x - from.x);
  const dy = Math.sign(to.y - from.y);
  for (let x = from.x, y = from.y; ; x += dx, y += dy) {
    tiles.push({ x, y });
    if (x === to.x && y === to.y) break;
  }
  return tiles;
}

function fail(code: PlacementRejection, reason: string): { ok: false; code: PlacementRejection; reason: string } {
  return { ok: false, code, reason };
}

function formHint(form: PlacementForm): string {
  return form === 'near' ? '"near" a place' : form === 'at' ? '"at" a tile' : form === 'from_to' ? '"from" one place "to" another' : '"around" a place';
}
