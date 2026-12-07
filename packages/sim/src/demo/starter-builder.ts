import type { PlacementRequest } from '../building/placement-planner.js';
import { assessSiting, isOnDoorstep, isRoadOrBridge, sitingView } from '../building/siting.js';
import { ORTHOGONAL, type Point } from '../core/geometry.js';
import type { World } from '../world.js';
import { treeSpotsCoveringTile } from '../world/tree-room.js';
import { distance, tiles } from './clear-village.js';
import { fitsVillage } from './starter-spacing.js';
import { inSquare, interior, yardTile } from './starter-site.js';

export interface StarterPlacement {
  readonly id: string;
  readonly tiles: readonly Point[];
}

export interface StarterSkip {
  readonly id: string;
  readonly reason: string;
}

export const key = ({ x, y }: Point): string => `${x},${y}`;
export const beside = ({ x, y }: Point): Point[] => ORTHOGONAL.map(({ dx, dy }) => ({ x: x + dx, y: y + dy }));

export function straight(from: Point, to: Point): Point[] {
  return Array.from({ length: distance(from, to) + 1 }, (_, index) => ({
    x: from.x + index * Math.sign(to.x - from.x),
    y: from.y + index * Math.sign(to.y - from.y),
  }));
}

const REQUIRED_SITING = new Set(['back_clear', 'front_clear', 'not_hidden', 'off_doorstep', 'doorstep_free']);

export class StarterBuilder {
  readonly placed: StarterPlacement[] = [];
  readonly skipped: StarterSkip[] = [];
  readonly roads = new Map<string, Point>();
  readonly keepApproach = new Set<string>();
  readonly square: Point;
  world: World;

  constructor(world: World, square: Point) {
    this.world = world;
    this.square = square;
  }

  fork(): StarterBuilder {
    const trial = new StarterBuilder(this.world.fork(), this.square);
    trial.placed.push(...this.placed);
    for (const id of this.keepApproach) trial.keepApproach.add(id);
    for (const [id, point] of this.roads) trial.roads.set(id, point);
    return trial;
  }

  adopt(trial: StarterBuilder): void {
    this.world = trial.world;
    this.placed.splice(0, this.placed.length, ...trial.placed);
    for (const [id, point] of trial.roads) this.roads.set(id, point);
  }

  skip(id: string, reason: string): void {
    this.skipped.push({ id, reason });
  }

  clear(points: readonly Point[]): void {
    for (const { x, y } of points) {
      const feature = this.world.map.featureAt(x, y);
      if (feature !== undefined && yardTile(this.world, { x, y })) {
        this.world.applyUserEdit({ type: 'removeFeature', x, y });
      }
    }
  }

  edit(id: string, at: Point): boolean {
    const result = this.world.applyUserEdit({ type: 'placeFeature', kind: id, ...at });
    if (result.ok) this.placed.push({ id, tiles: [at] });
    return result.ok;
  }

  place(request: Omit<PlacementRequest, 'source'>): string | undefined {
    const result = this.world.place({ ...request, source: 'user' });
    if (!result.accepted) return result.reason;
    this.placed.push({ id: request.placeable, tiles: result.tiles });
    return undefined;
  }

  road(points: readonly Point[]): void {
    const added = points.filter((p) => !this.roads.has(key(p)));
    this.clear(added);
    const paved = added.filter(({ x, y }) => {
      if (!this.world.applyUserEdit({ type: 'setGround', x, y, ground: 'road' }).ok) return false;
      this.roads.set(key({ x, y }), { x, y });
      return true;
    });
    if (paved.length > 0) this.placed.push({ id: 'road', tiles: paved });
  }

  ground(id: 'dirt' | 'meadow', points: readonly Point[]): void {
    if (id === 'dirt') this.clear(points.filter((p) => {
      const feature = this.world.map.featureAt(p.x, p.y);
      return feature !== undefined && this.world.kinds.features.get(feature.kind)?.blocksMovement === true;
    }));
    const painted = points.filter((p) => !this.roads.has(key(p)) && yardTile(this.world, p) &&
      this.world.applyUserEdit({ type: 'setGround', ground: id, ...p }).ok);
    if (painted.length > 0) this.placed.push({ id, tiles: painted });
  }

  canPave(points: readonly Point[]): boolean {
    const added = new Set(points.map(key));
    const road = (p: Point): boolean => !inSquare(this.square, p) && (added.has(key(p)) || this.roads.has(key(p)));
    return points.every((p) => {
      if (!this.roadable(p)) return false;
      if (inSquare(this.square, p) || this.roads.has(key(p))) return true;
      return [[1, 0], [0, 1]].every(([dx, dy]) => {
        let run = 1;
        for (const side of [1, -1]) {
          for (let step = 1; road({ x: p.x + side * step * dx!, y: p.y + side * step * dy! }); step++) run++;
        }
        return run <= 9;
      });
    });
  }

  canStand(id: string, at: Point): boolean {
    const { world } = this;
    const definition = world.placeables.get(id);
    if (definition === undefined) return false;
    const { w, h } = definition.footprint;
    const view = sitingView(world.map, world.kinds);
    if (!tiles(at, w, h).every((p) => yardTile(world, p) && !isRoadOrBridge(view, p.x, p.y))) return false;
    const standingView = { ...view, featureAt: (x: number, y: number) =>
      yardTile(world, { x, y }) ? undefined : view.featureAt(x, y) };
    const footprint = { ...at, w, h };
    const report = assessSiting(standingView, definition.siting, footprint);
    if (report.broken.length > 0 || report.unmet.some(({ rule }) => REQUIRED_SITING.has(rule.type))) return false;
    // Check the other building's view too, since it may be taller than this piece.
    const kind = 'feature' in definition.becomes ? world.kinds.features.get(definition.becomes.feature) : undefined;
    if (kind === undefined) return true;
    if (!fitsVillage(this, { ...footprint, kind: kind.id })) return false;
    const proposed = { ...view, featureAt: (x: number, y: number) =>
      x >= at.x && x < at.x + w && y >= at.y && y < at.y + h
        ? { ...footprint, kind: kind.id, id: 'proposed', usesLeft: 0, placedBy: 'user' as const, changeAtMs: null } : view.featureAt(x, y) };
    return world.features().every((feature) => {
      if (distance(feature, at) > 16) return true;
      const rules = world.placeables.get(feature.kind)?.siting.filter(({ rule }) => REQUIRED_SITING.has(rule.type));
      if (rules === undefined) return true;
      const before = assessSiting(view, rules, feature).unmet;
      const after = assessSiting(proposed, rules, feature).unmet;
      return after.every((requirement) => before.includes(requirement));
    });
  }

  stand(id: string, options: readonly Point[], reason = 'no clear footprint in the intended part of the village'): Point | undefined {
    const definition = this.world.placeables.get(id);
    for (const at of options) {
      if (definition === undefined || !this.canStand(id, at)) continue;
      const { w, h } = definition.footprint;
      const plot = tiles(at, w, h);
      this.clear(plot);
      const refusal = this.place({ placeable: id, at });
      if (refusal === undefined) return at;
      reason = refusal;
    }
    this.skip(id, reason);
    return undefined;
  }

  roadable(p: Point): boolean {
    if (this.keepApproach.has(key(p))) return false;
    if (this.roads.has(key(p))) return true;
    if (beside(p).some((q) => this.keepApproach.has(key(q)))) return false;
    if (!yardTile(this.world, p) || this.world.map.groundAt(p.x, p.y) === 'tilled_soil') return false;
    for (let row = 1; row <= 5; row++) {
      const building = this.world.map.featureAt(p.x, p.y + row);
      if (building === undefined) continue;
      const back = this.world.placeables.get(building.kind)?.siting.find(({ rule }) => rule.type === 'back_clear')?.rule;
      if (back?.type === 'back_clear' && building.y > p.y && building.y - p.y <= back.rows) return false;
    }
    return true;
  }

  /** Prefer the shortest connection with few bends, and keep paths out of reserved footprints. */
  connect(target: Point, limit: number, reserved: ReadonlySet<string> = new Set(), allowTwoTurns = false, paved = true,
    originsFrom: Iterable<Point> = this.roads.values()): Point[] | undefined {
    const valid = (p: Point): boolean => !reserved.has(key(p)) && this.roadable(p) &&
      (!paved || this.roads.has(key(p)) || !beside(p).some((q) => inSquare(this.square, q)));
    if (!valid(target)) return undefined;
    let best: { path: Point[]; score: number } | undefined;
    const origins = [...originsFrom].filter((p) => distance(p, target) <= limit)
      .sort((a, b) => distance(a, target) - distance(b, target));
    for (const start of origins) {
      const length = distance(start, target);
      if (best !== undefined && length + 1 >= best.score) break;
      const route = (turns: readonly Point[]): void => {
        const path = turns.flatMap((turn, index) => index === 0 ? [turn] : straight(turns[index - 1]!, turn).slice(1));
        const score = path.length + 2 * (turns.length - 2);
        if (path.length > limit + 1 || (best !== undefined && best.score <= score) || !path.every(valid) ||
          (paved && !this.canPave(path))) return;
        const lastRoad = path.findLastIndex((p) => this.roads.has(key(p)));
        best = { path: path.slice(lastRoad), score };
      };
      if (start.x === target.x || start.y === target.y) route([start, target]);
      else {
        route([start, { x: start.x, y: target.y }, target]);
        route([start, { x: target.x, y: start.y }, target]);
        if (allowTwoTurns) {
          for (let x = Math.min(start.x, target.x) + 1; x < Math.max(start.x, target.x); x++) {
            route([start, { x, y: start.y }, { x, y: target.y }, target]);
          }
          for (let y = Math.min(start.y, target.y) + 1; y < Math.max(start.y, target.y); y++) {
            route([start, { x: start.x, y }, { x: target.x, y }, target]);
          }
        }
      }
    }
    if (best) return best.path;
    return paved && allowTwoTurns && limit > 15 ? this.detour(target, limit, valid) : undefined;
  }

  private detour(target: Point, limit: number, valid: (p: Point) => boolean): Point[] | undefined {
    const queue = [{ path: [target], heading: '', run: 1 }];
    const seen = new Set<string>();
    for (const { path, heading, run } of queue) {
      const point = path.at(-1)!;
      if (this.roads.has(key(point)) && this.canPave(path)) return path.reverse();
      if (path.length > limit) continue;
      for (const { dx, dy, dir } of ORTHOGONAL) {
        const next = { x: point.x + dx, y: point.y + dy };
        const stretch = heading === dir ? run + 1 : 2;
        const state = `${key(next)},${dir},${stretch}`;
        if (stretch > 9 || seen.has(state) || !valid(next) || path.some((p) => key(p) === key(next))) continue;
        seen.add(state);
        queue.push({ path: [...path, next], heading: dir, run: stretch });
      }
    }
    return undefined;
  }

  shadeClear(): void {
    const { world } = this;
    const view = sitingView(world.map, world.kinds);
    const occupied = [...this.roads.values(), ...world.features().flatMap((f) =>
      world.kinds.features.get(f.kind)?.tags.includes('built') ? tiles(f, f.w, f.h) : [])];
    const trees = new Map<string, Point>();
    for (const point of occupied) {
      for (const p of treeSpotsCoveringTile(point.x, point.y)) {
        if (!interior(world, p) || isOnDoorstep(view, null, p.x, p.y)) continue;
        const feature = world.map.featureAt(p.x, p.y);
        if (feature && world.kinds.features.get(feature.kind)?.tags.includes('tree')) trees.set(feature.id, p);
      }
    }
    this.clear([...trees.values()]);
  }
}
