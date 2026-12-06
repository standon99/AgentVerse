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
  /** Seeding stops while the tree count is at or above this. */
  readonly maxTrees: number;
  /** Pebbles stop settling back into rocks while the rock count is at or above this (what the world was made with). */
  readonly maxRocks: number;
}

/**
 * Slow natural change: saplings grow up, stumps sprout or rot, bushes bear fruit again, pebbles
 * settle back into rocks (while there are fewer rocks than the world began with), and mature trees
 * seed saplings nearby while the woods are below their cap. Runs at a coarse
 * cadence, since nothing here needs to be smoother than a second. Anything the user placed or
 * protected is left exactly as it is.
 */
export class NatureSystem {
  private readonly sim: SimServices;
  private readonly config: NatureConfig;
  private nextGrowthMs: number;
  private nextSpreadMs: number;

  constructor(sim: SimServices, config: NatureConfig, state?: NatureState) {
    this.sim = sim;
    this.config = config;
    this.nextGrowthMs = state?.nextGrowthMs ?? config.growthEveryMs;
    this.nextSpreadMs = state?.nextSpreadMs ?? config.spreadEveryMs;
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
  }

  /** Number of features tagged "tree", any stage. */
  treeCount(): number {
    return this.countTagged('tree');
  }

  /** Number of features tagged "rock" (pebbles are not rocks yet). */
  rockCount(): number {
    return this.countTagged('rock');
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
    // Kinds with a tag below grow back only while the world holds fewer than its cap of them.
    const caps = [
      { tag: 'tree', max: this.config.maxTrees },
      { tag: 'rock', max: this.config.maxRocks },
    ];
    const counts = new Map<string, number>();
    const count = (tag: string): number => {
      let n = counts.get(tag);
      if (n === undefined) {
        n = this.countTagged(tag);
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
      // Growth carries on everywhere; decay waits while the thing is the user's, protected, or in use.
      const held = transition.growth !== true && protection.isProtected(f.x, f.y, 'world');
      if (held || this.isBeingWorked(f.id)) {
        // Try again later rather than never: protection may be lifted, work may finish.
        f.changeAtMs = at + transition.afterMs;
        continue;
      }
      // A stump may resprout, but not once the woods are at their cap: then it rots instead. The
      // same goes for pebbles and the rocks.
      const allowed = transition.into.filter((o) => {
        if (o.kind === null) return true;
        const into = kinds.features.require(o.kind);
        if (hasTag(into, 'tree') && !hasTag(kind, 'tree') && whatTreeWouldCover(view, f.x, f.y) !== null) return false;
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
    let trees = this.treeCount();
    if (trees >= this.config.maxTrees) return;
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
      if (++trees >= this.config.maxTrees) return;
    }
  }

  /** A tree being chopped should not turn into a stump in the villager's hands. */
  private isBeingWorked(featureId: string): boolean {
    for (const v of this.sim.villagers.values()) if (v.task?.target.featureId === featureId) return true;
    return false;
  }
}
