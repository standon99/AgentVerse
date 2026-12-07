import { replenishWildAnimals, WILD_ARRIVAL_MS } from '../animals/wild-population.js';
import type { SimServices } from '../actions/sim-services.js';
import { hasTag } from './kinds.js';
import { treeRoomView, whatTreeWouldCover } from './tree-room.js';

export interface NatureState {
  readonly nextGrowthMs: number;
  readonly nextSpreadMs: number;
}

export interface NatureConfig {
  /** How often timed changes (growth, rot) are applied. */
  readonly growthEveryMs: number;
  /** How often mature trees get a chance to seed. */
  readonly spreadEveryMs: number;
  /** Seeding and natural regrowth stop at the starting tree count. */
  readonly maxTrees: number;
  /** Pebbles stop settling back into rocks while the rock count is at or above this (what the world was made with). */
  readonly maxRocks: number;
}

/**
 * Slow natural change: saplings grow up, stumps sprout or rot, bushes bear fruit again, pebbles
 * settle back into rocks (while there are fewer rocks than the world began with), and mature trees
 * seed saplings nearby while the woods are below their cap. Runs at a coarse
 * cadence, since nothing here needs to be smoother than a second. Growth can continue on protected
 * tiles, and stumps left by felling resolve on time.
 */
export class NatureSystem {
  private readonly sim: SimServices;
  private readonly config: NatureConfig;
  private nextGrowthMs: number;
  private nextSpreadMs: number;
  private nextWildMs: number;

  constructor(sim: SimServices, config: NatureConfig, state?: NatureState) {
    this.sim = sim;
    this.config = config;
    this.nextGrowthMs = state?.nextGrowthMs ?? config.growthEveryMs;
    this.nextSpreadMs = state?.nextSpreadMs ?? config.spreadEveryMs;
    this.nextWildMs = (Math.floor(sim.clock.timeMs / WILD_ARRIVAL_MS) + 1) * WILD_ARRIVAL_MS;
  }

  get state(): NatureState {
    return { nextGrowthMs: this.nextGrowthMs, nextSpreadMs: this.nextSpreadMs };
  }

  update(now: number): void {
    while (now >= this.nextGrowthMs) {
      this.grow(this.nextGrowthMs);
      this.nextGrowthMs += this.config.growthEveryMs;
    }
    while (now >= this.nextSpreadMs) {
      this.spread();
      this.nextSpreadMs += this.config.spreadEveryMs;
    }
    while (now >= this.nextWildMs) {
      replenishWildAnimals(this.sim, this.nextWildMs);
      this.nextWildMs += WILD_ARRIVAL_MS;
    }
  }

  /** Number of features tagged "tree", any stage. */
  treeCount(): number {
    return this.countTagged('tree');
  }

  /** Number of features tagged "rock" (pebbles are not rocks yet). */
  rockCount(): number {
    return this.countTagged('rock');
  }

  /** Reserve room for planting already underway so natural regrowth cannot take its place. */
  hasRoomForPlanting(): boolean {
    return this.treeCount() + this.pendingPlantings() < this.config.maxTrees;
  }

  private pendingPlantings(): number {
    let pending = 0;
    for (const villager of this.sim.villagers.values()) {
      if (villager.task?.actionId === 'plant_sapling') pending++;
    }
    return pending;
  }

  private countTagged(tag: string): number {
    let n = 0;
    for (const f of this.sim.grid.allFeatures()) {
      const kind = this.sim.kinds.features.get(f.kind);
      if (kind !== undefined && hasTag(kind, tag)) n++;
    }
    return n;
  }

  private grow(at: number): void {
    const { grid, kinds, rng, protection, editor } = this.sim;
    const view = treeRoomView(grid, kinds);
    const caps = [
      { tag: 'tree', max: this.config.maxTrees },
      { tag: 'rock', max: this.config.maxRocks },
    ];
    const counts = new Map<string, number>();
    const count = (tag: string): number => {
      let n = counts.get(tag);
      if (n === undefined) {
        n = this.countTagged(tag) + (tag === 'tree' ? this.pendingPlantings() : 0);
        counts.set(tag, n);
      }
      return n;
    };
    const rain = this.sim.weather.effects.cropGrowth;
    for (const f of grid.allFeatures()) {
      if (f.changeAtMs === null) continue;
      const kind = kinds.features.require(f.kind);
      // Rain brings rain-fed growth forward: each wet second counts as `cropGrowth` seconds.
      if (rain !== 1 && kind.rainFed === true) f.changeAtMs -= (rain - 1) * this.config.growthEveryMs;
      if (f.changeAtMs > at) continue;
      const transition = kind.transition;
      if (transition === undefined) {
        f.changeAtMs = null;
        continue;
      }
      // A stump left by felling resolves on time. Hand-placed stumps and other protected features keep their protection.
      const stump = hasTag(kind, 'stump');
      const held = transition.growth !== true && (stump ? f.placedBy === 'user' : protection.isProtected(f.x, f.y, 'world'));
      if (held) {
        // Try again later rather than never: protection may be lifted.
        f.changeAtMs = at + transition.afterMs;
        continue;
      }
      // A stump's few minutes are a promise, so someone walking over to clear it does not hold it
      // up (their task just ends when it has sprouted or rotted). Anything else waits for the work.
      if (!stump && this.isBeingWorked(f.id)) {
        // Try again later once the work has finished.
        f.changeAtMs = at + transition.afterMs;
        continue;
      }
      // A stump may resprout, but not once the woods are at their cap: then it rots instead. The
      // same goes for pebbles and the rocks.
      const allowed = transition.into.filter((o) => {
        if (o.kind === null) return true;
        const into = kinds.features.require(o.kind);
        if (hasTag(into, 'tree') && !hasTag(kind, 'tree')) {
          if (grid.waterAt(f.x, f.y) > 0 || kinds.ground.get(grid.groundAt(f.x, f.y))?.fertile !== true) return false;
          if (whatTreeWouldCover(view, f.x, f.y) !== null) return false;
        }
        return !caps.some((c) => hasTag(into, c.tag) && !hasTag(kind, c.tag) && count(c.tag) >= c.max);
      });
      const outcome = rng.weighted(allowed, (o) => o.weight);
      if (outcome === undefined) {
        f.changeAtMs = at + transition.afterMs;
        continue;
      }
      const after = outcome.kind === null ? undefined : kinds.features.require(outcome.kind);
      editor.changeFeature(f, outcome.kind, 'world');
      for (const c of caps) {
        if (!counts.has(c.tag)) continue;
        counts.set(c.tag, count(c.tag) + (after !== undefined && hasTag(after, c.tag) ? 1 : 0) - (hasTag(kind, c.tag) ? 1 : 0));
      }
    }
  }

  private spread(): void {
    const { grid, kinds, rng, protection, editor } = this.sim;
    let trees = this.treeCount() + this.pendingPlantings();
    const limit = this.config.maxTrees;
    if (trees >= limit) return;
    const view = treeRoomView(grid, kinds);
    const minutes = this.config.spreadEveryMs / 60_000;
    for (const f of grid.allFeatures()) {
      const spec = kinds.features.get(f.kind)?.spread;
      if (spec === undefined || !rng.chance(spec.chancePerMinute * minutes)) continue;
      const x = f.x + rng.int(-spec.radius, spec.radius + 1);
      const y = f.y + rng.int(-spec.radius, spec.radius + 1);
      if (!grid.inBounds(x, y) || grid.featureAt(x, y) !== undefined || grid.waterAt(x, y) > 0) continue;
      if (kinds.ground.get(grid.groundAt(x, y))?.fertile !== true || protection.isProtected(x, y, 'world')) continue;
      if (whatTreeWouldCover(view, x, y) !== null) continue;
      editor.placeFeature(x, y, spec.kind, 'world');
      if (++trees >= limit) return;
    }
  }

  /** A tree being chopped should not turn into a stump in the villager's hands. */
  private isBeingWorked(featureId: string): boolean {
    for (const v of this.sim.villagers.values()) if (v.task?.target.featureId === featureId) return true;
    return false;
  }
}
