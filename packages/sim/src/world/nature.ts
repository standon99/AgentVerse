import type { SimServices } from '../actions/sim-services.js';
import { hasTag } from './kinds.js';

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
}

/**
 * Slow natural change: saplings grow up, stumps sprout or rot, bushes bear fruit again, and
 * mature trees seed saplings nearby while the woods are below their cap. Runs at a coarse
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
    let n = 0;
    for (const f of this.sim.grid.allFeatures()) {
      const kind = this.sim.kinds.features.get(f.kind);
      if (kind !== undefined && hasTag(kind, 'tree')) n++;
    }
    return n;
  }

  private grow(at: number): void {
    const { grid, kinds, rng, protection, editor } = this.sim;
    let trees = -1;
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
      // A stump may resprout, but not once the woods are at their cap: then it rots instead.
      if (trees < 0) trees = this.treeCount();
      const atCap = trees >= this.config.maxTrees;
      const allowed = transition.into.filter((o) => !(atCap && !hasTag(kind, 'tree') && o.kind !== null && hasTag(kinds.features.require(o.kind), 'tree')));
      const outcome = rng.weighted(allowed, (o) => o.weight);
      if (outcome === undefined) {
        f.changeAtMs = at + transition.afterMs;
        continue;
      }
      const after = outcome.kind === null ? undefined : kinds.features.require(outcome.kind);
      editor.changeFeature(f, outcome.kind, 'world');
      trees += (after !== undefined && hasTag(after, 'tree') ? 1 : 0) - (hasTag(kind, 'tree') ? 1 : 0);
    }
  }

  private spread(): void {
    const { grid, kinds, rng, protection, editor } = this.sim;
    let trees = this.treeCount();
    if (trees >= this.config.maxTrees) return;
    const minutes = this.config.spreadEveryMs / 60_000;
    for (const f of grid.allFeatures()) {
      const spec = kinds.features.get(f.kind)?.spread;
      if (spec === undefined || !rng.chance(spec.chancePerMinute * minutes)) continue;
      const x = f.x + rng.int(-spec.radius, spec.radius + 1);
      const y = f.y + rng.int(-spec.radius, spec.radius + 1);
      if (!grid.inBounds(x, y) || grid.featureAt(x, y) !== undefined || grid.waterAt(x, y) > 0) continue;
      if (kinds.ground.get(grid.groundAt(x, y))?.fertile !== true || protection.isProtected(x, y, 'world')) continue;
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
