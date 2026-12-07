import { ALL_DIRECTIONS, octile, type Point } from '../core/geometry.js';
import { MinHeap } from '../core/min-heap.js';
import type { KindRegistries } from '../world/kinds.js';
import type { TileGrid } from '../world/tile-grid.js';

/** What walking costs on each tile. */
export interface Walkability {
  readonly width: number;
  readonly height: number;
  /** Cost multiplier for stepping onto the tile; `Infinity` when it cannot be entered. */
  costAt(x: number, y: number): number;
  /** The cheapest any tile can be (roads); keeps the A* estimate from overshooting. Default 1. */
  readonly minCost?: number;
}

/** Water depth from which water counts as deep (lakes); kept for digests and generation. */
export const DEEP_WATER = 2;
/** Retained for tools that model wading; the world itself no longer lets villagers wade. */
export const SHALLOW_WATER_COST = 2.5;

/**
 * Walking costs read from the live world. Blocking features stop villagers, and so does water of
 * any depth: only a bridge, or a dam (its dry crest and its shallow spillway), gets them across.
 */
export class WorldWalkability implements Walkability {
  readonly width: number;
  readonly height: number;
  private readonly grid: TileGrid;
  private readonly kinds: KindRegistries;

  constructor(grid: TileGrid, kinds: KindRegistries) {
    this.grid = grid;
    this.kinds = kinds;
    this.width = grid.width;
    this.height = grid.height;
  }

  get minCost(): number {
    let min = 1;
    for (const g of this.kinds.ground.all()) min = Math.min(min, g.walkCost);
    return min;
  }

  costAt(x: number, y: number): number {
    if (!this.grid.inBounds(x, y)) return Infinity;
    const feature = this.grid.featureAt(x, y);
    const kind = feature === undefined ? undefined : this.kinds.features.get(feature.kind);
    if (kind?.blocksMovement === true) return Infinity;
    if (this.grid.waterAt(x, y) > 0) {
      if (kind?.crossesWater === true) return this.minCost;
      // The spillway is shallow water over the opening; the rest of the dam is dry and never gets here.
      if (kind?.blocksWater === true) return this.kinds.ground.get(this.grid.groundAt(x, y))?.walkCost ?? 1;
      return Infinity;
    }
    return this.kinds.ground.get(this.grid.groundAt(x, y))?.walkCost ?? 1;
  }

  isWalkable(x: number, y: number): boolean {
    return Number.isFinite(this.costAt(x, y));
  }
}

/**
 * A* over the tile grid in eight directions. A diagonal step is allowed only when both tiles it
 * squeezes between are walkable, so villagers never cut the corner of a tree or a pond. The
 * start tile may itself be blocked (a villager the water rose around can still walk out).
 */
export class Pathfinder {
  private readonly map: Walkability;
  private readonly g: Float64Array;
  private readonly cameFrom: Int32Array;
  private readonly stamp: Uint32Array;
  private readonly closed: Uint32Array;
  private generation = 0;
  private readonly minCost: number;

  constructor(map: Walkability) {
    this.map = map;
    this.minCost = map.minCost ?? 1;
    const n = map.width * map.height;
    this.g = new Float64Array(n);
    this.cameFrom = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
  }

  /**
   * The cheapest path from `from` to any of `goals`, excluding the start tile and ending on a goal.
   * Returns an empty path when already on a goal and null when no goal can be reached.
   */
  findPath(from: Point, goals: readonly Point[]): Point[] | null {
    const { width, height } = this.map;
    const goalSet = new Set<number>();
    for (const goal of goals) {
      if (goal.x < 0 || goal.y < 0 || goal.x >= width || goal.y >= height) continue;
      if (goal.x === from.x && goal.y === from.y) return [];
      if (Number.isFinite(this.map.costAt(goal.x, goal.y))) goalSet.add(goal.y * width + goal.x);
    }
    if (goalSet.size === 0) return null;
    // With many goals the heuristic would cost more than it saves; plain Dijkstra is still fast here.
    const goalList = goalSet.size <= 24 ? goals : [];
    const scale = this.minCost;
    const h = (x: number, y: number): number => {
      let best = goalList.length === 0 ? 0 : Infinity;
      for (const goal of goalList) best = Math.min(best, octile({ x, y }, goal));
      return best * scale;
    };

    const gen = ++this.generation;
    const start = from.y * width + from.x;
    const open = new MinHeap();
    this.stamp[start] = gen;
    this.g[start] = 0;
    this.cameFrom[start] = -1;
    open.push(start, h(from.x, from.y));

    for (let c = open.pop(); c !== undefined; c = open.pop()) {
      if (this.closed[c] === gen) continue;
      this.closed[c] = gen;
      if (goalSet.has(c)) return this.unwind(c, start);
      const cx = c % width;
      const cy = (c - cx) / width;
      const gc = this.g[c] as number;
      for (const o of ALL_DIRECTIONS) {
        const nx = cx + o.dx;
        const ny = cy + o.dy;
        const cost = this.map.costAt(nx, ny);
        if (!Number.isFinite(cost)) continue;
        const diagonal = o.dx !== 0 && o.dy !== 0;
        if (diagonal && (!Number.isFinite(this.map.costAt(cx + o.dx, cy)) || !Number.isFinite(this.map.costAt(cx, cy + o.dy)))) continue;
        const ni = ny * width + nx;
        if (this.closed[ni] === gen) continue;
        const tentative = gc + cost * (diagonal ? Math.SQRT2 : 1);
        if (this.stamp[ni] === gen && tentative >= (this.g[ni] as number)) continue;
        this.stamp[ni] = gen;
        this.g[ni] = tentative;
        this.cameFrom[ni] = c;
        open.push(ni, tentative + h(nx, ny));
      }
    }
    return null;
  }

  private unwind(goal: number, start: number): Point[] {
    const { width } = this.map;
    const path: Point[] = [];
    for (let c = goal; c !== start; c = this.cameFrom[c] as number) {
      path.push({ x: c % width, y: Math.floor(c / width) });
    }
    return path.reverse();
  }
}
