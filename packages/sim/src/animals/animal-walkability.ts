import { formatPoint } from '../core/geometry.js';
import type { Walkability } from '../villagers/pathfinder.js';
import { hasTag, type KindRegistries } from '../world/kinds.js';
import type { TileGrid } from '../world/tile-grid.js';
import { isWildMeadow } from './wild-behaviour.js';

/** What a swimmer pays to step onto water: less than open ground, so it prefers the water. */
export const SWIM_COST = 0.6;
/** Land costs a swimmer this much more than it costs a walker. */
const SWIMMER_LAND_FACTOR = 1.5;

/** Features that stop animals even where villagers pass (a gate lets people through, not livestock). */
const ANIMAL_BARRIERS = ['wall', 'fence', 'gate'];

/**
 * Where an animal may stand. Walls, fences and gates stop it (so a fenced pen with a gate keeps
 * animals in while villagers come and go), water stops everything but swimmers, and a bridge
 * is walkable. Nothing about villagers or other animals matters here: animals never block anyone
 * and are never blocked.
 */
export class AnimalWalkability implements Walkability {
  readonly width: number;
  readonly height: number;
  private readonly grid: TileGrid;
  private readonly kinds: KindRegistries;
  private readonly swims: boolean;
  private readonly wild: string | undefined;

  constructor(grid: TileGrid, kinds: KindRegistries, swims: boolean, wild?: string) {
    this.grid = grid;
    this.kinds = kinds;
    this.swims = swims;
    this.wild = wild;
    this.width = grid.width;
    this.height = grid.height;
  }

  get minCost(): number {
    let min = this.swims ? SWIM_COST : 1;
    for (const g of this.kinds.ground.all()) min = Math.min(min, g.walkCost);
    return min;
  }

  costAt(x: number, y: number): number {
    if (!this.grid.inBounds(x, y)) return Infinity;
    const feature = this.grid.featureAt(x, y);
    const kind = feature === undefined ? undefined : this.kinds.features.get(feature.kind);
    if (kind !== undefined && (kind.blocksMovement || ANIMAL_BARRIERS.some((t) => hasTag(kind, t)))) return Infinity;
    const groundId = this.grid.groundAt(x, y);
    if (this.wild !== undefined) {
      if (this.grid.waterAt(x, y) > 0 || (kind && hasTag(kind, 'building'))) return Infinity;
      if (!isWildMeadow(groundId) && !(this.wild === 'fox' && groundId === 'dirt') &&
          !(this.wild === 'rabbit' && groundId === 'tilled_soil' && feature === undefined && this.isFieldEdge(x, y))) return Infinity;
    }
    const ground = this.kinds.ground.get(groundId)?.walkCost ?? 1;
    if (this.grid.waterAt(x, y) > 0) {
      if (kind?.crossesWater === true) return ground;
      return this.swims ? SWIM_COST : Infinity;
    }
    return this.swims ? ground * SWIMMER_LAND_FACTOR : ground;
  }

  private isFieldEdge(x: number, y: number): boolean {
    return [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]].some(([nx, ny]) =>
      nx !== undefined && ny !== undefined && this.grid.inBounds(nx, ny) && isWildMeadow(this.grid.groundAt(nx, ny)));
  }

  isStandable(x: number, y: number): boolean {
    return Number.isFinite(this.costAt(x, y));
  }

  /** Why the tile is no place for this animal, or null when it is. */
  whyNot(x: number, y: number): string | null {
    if (!this.grid.inBounds(x, y)) return `tile ${formatPoint({ x, y })} is off the map`;
    if (this.isStandable(x, y)) return null;
    const feature = this.grid.featureAt(x, y);
    const kind = feature === undefined ? undefined : this.kinds.features.get(feature.kind);
    if (kind !== undefined && (kind.blocksMovement || ANIMAL_BARRIERS.some((t) => hasTag(kind, t)))) return `a ${kind.label} is in the way at ${formatPoint({ x, y })}`;
    if (this.grid.waterAt(x, y) > 0) return `${formatPoint({ x, y })} is under water`;
    return `unsuitable ground at ${formatPoint({ x, y })}`;
  }
}
