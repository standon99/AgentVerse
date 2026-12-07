import { chebyshev } from '../core/geometry.js';
import { hasTag } from '../world/kinds.js';
import type { Intent, IntentResult, IntentTarget } from '../actions/action-types.js';
import type { SimServices } from '../actions/sim-services.js';
import type { Villager } from '../villagers/villager.js';
import { surplusOf } from '../actions/rules.js';
import type { Feature } from '../world/tile-grid.js';

/** A villager keeps this much of each item and stores the rest (see the `store` action). */
const KEEP = 4;

/** What scoring functions may consult. */
export interface AutonomyContext {
  readonly sim: SimServices;
  readonly treeCount: number;
  /** Size the woods should hover around. */
  readonly treeTarget: number;
  /** The nearest idle, free villager within chatting distance, if any. */
  partnerFor(villager: Villager): Villager | undefined;
  /** Materials open sites still lack beyond what villagers already carry, by item. */
  readonly shortfall: Readonly<Record<string, number>>;
  /** Materials open sites lack at all (some villager may already carry them). */
  readonly siteNeeds: ReadonlySet<string>;
  /** Materials open sites lack that some storehouse holds, so they can be fetched rather than gathered. */
  readonly stocked: ReadonlySet<string>;
  /** Tags of every feature on the map, plus `water` and `animal`: what a pastime could be had with. */
  readonly present: ReadonlySet<string>;
  /** Working quarries, in tile order. */
  readonly quarries: readonly Feature[];
  /** Finished storehouses in the village. */
  readonly storehouses: number;
  /** Sites with every material delivered, waiting for work. */
  readonly readySites: number;
  /** Empty tilled soil, and ripe crops. */
  readonly sowable: number;
  readonly ripe: number;
}

/**
 * One thing autonomy may choose, with how much a villager wants it right now (0 = not at all).
 * A list of these is data the planner is given, so a theme can add its own scripted habits.
 */
export interface AutonomyOption {
  readonly actionId: string;
  score(villager: Villager, ctx: AutonomyContext): number;
  target?(villager: Villager, ctx: AutonomyContext): IntentTarget;
  /** Targets to try in order (the first the world accepts wins); instead of `target`. */
  targets?(villager: Villager, ctx: AutonomyContext): IntentTarget[];
  /** Still chosen in a storm (resting, eating, sheltering); outdoor work pauses. */
  readonly indoor?: boolean;
}

/** Which action gathers each building material; data, so a theme with new materials adds a line. */
export const SUPPLY_ACTIONS: Readonly<Record<string, string>> = { wood: 'chop_tree', stone: 'gather_stone' };

export interface AutonomyState {
  readonly enabled: boolean;
  readonly intervalMs: number;
  readonly nextRunMs: number;
}

const CHAT_RADIUS = 14;

/** Woodcutting and planting pull the tree count towards the target from both sides. */
function forestPressure(ctx: AutonomyContext): number {
  return ctx.treeTarget <= 0 ? 0 : ctx.treeCount / ctx.treeTarget - 1;
}

/** Below this share of its starting size the forest is spared: only real needs fell trees. */
const LOW_FOREST = 0.7;

/** Allow casual wood gathering only while the forest can sustain replacement planting. */
function idleChopScore(v: Villager, c: AutonomyContext): number {
  if (v.count('wood') >= 8) return 0;
  const pressure = forestPressure(c);
  return pressure > 0 || pressure < LOW_FOREST - 1 ? 0 : 2;
}

/** A working quarry never runs dry, so stone is cut there when one can be reached; else any rock. */
function stoneTargets(v: Villager, c: AutonomyContext): IntentTarget[] {
  const nearest = [...c.quarries].sort((a, b) => chebyshev(v.position, a) - chebyshev(v.position, b) || (a.id < b.id ? -1 : 1)).slice(0, 2);
  return [...nearest.map((f): IntentTarget => ({ type: 'feature', featureId: f.id })), { type: 'none' }];
}

/** Fair weather in daylight: when sitting about outdoors is pleasant. */
function pleasant(c: AutonomyContext): boolean {
  const w = c.sim.weather.kind;
  return c.sim.clock.phase === 'day' && w !== 'rain' && w !== 'storm';
}

export const DEFAULT_AUTONOMY_OPTIONS: readonly AutonomyOption[] = [
  { actionId: 'shelter', indoor: true, score: (_v, c) => (c.sim.weather.effects.seekShelter ? 500 : 0) },
  { actionId: 'sleep', indoor: true, score: (v, c) => (c.sim.clock.isNight ? 90 : v.needs.energy < 25 ? 70 : 0) },
  { actionId: 'rest', indoor: true, score: (v) => (v.needs.energy < 45 ? 60 - v.needs.energy : 0) },
  { actionId: 'eat', indoor: true, score: (v) => (v.needs.energy < 60 && (v.count('food') > 0 || v.count('berries') > 0 || v.count('fish') > 0) ? 30 : 0) },
  // Building what the user or director placed: bring what a site lacks, or work a ready one.
  {
    actionId: 'construct',
    score: (v, c) => ([...c.siteNeeds].some((i) => v.count(i) > 0) ? 70 : [...c.stocked].some((i) => v.count(i) < (c.sim.kinds.items.get(i)?.carryLimit ?? Infinity)) ? 62 : c.readySites > 0 ? 50 : 0),
  },
  // Nothing better to do and arms full: put the surplus in a storehouse, where builders draw on it.
  { actionId: 'store', score: (v, c) => (c.storehouses > 0 && surplusOf(v.inventory, KEEP).length > 0 ? 45 : 0) },
  ...Object.entries(SUPPLY_ACTIONS).map(([item, actionId]): AutonomyOption => ({
    actionId,
    score: (v, c) => ((c.shortfall[item] ?? 0) > 0 && v.count(item) < 6 ? 40 : 0),
    ...(actionId === 'gather_stone' ? { targets: stoneTargets } : {}),
  })),
  { actionId: 'harvest', score: (v, c) => (c.ripe > 0 && v.count('food') < 8 ? 40 : 0) },
  { actionId: 'sow', score: (v, c) => (c.sowable > 0 && v.count('seeds') > 0 ? 32 : 0) },
  {
    actionId: 'chat',
    score: (v, c) => (v.needs.social < 55 && c.partnerFor(v) !== undefined ? 75 - v.needs.social : 0),
    target: (v, c) => {
      const partner = c.partnerFor(v);
      return partner === undefined ? { type: 'none' } : { type: 'villager', villagerId: partner.id };
    },
  },
  { actionId: 'wander', score: (v) => 8 + v.needs.curiosity * 0.35 },
  { actionId: 'fish', score: (v) => (v.count('fish') < 3 ? 5 + v.needs.curiosity * 0.2 : 0) },
  { actionId: 'chop_tree', score: idleChopScore },
  // Only while the woods are short of their size: nothing else holds planting back, so it stops at the target.
  { actionId: 'plant_sapling', score: (_v, c) => (forestPressure(c) < 0 ? Math.max(2, Math.min(45, -forestPressure(c) * 220)) : 0) },
  // Rocks do not grow back, so villagers only keep a little stone on hand.
  { actionId: 'gather_stone', score: (v) => (v.count('stone') < 2 ? 5 : 0), targets: stoneTargets },
  // Pastimes, each only where a fitting place exists on the map (the world checks it is within reach):
  // the curious read under a tree or watch the water, the tired sit on a bench.
  { actionId: 'read', score: (v, c) => (c.present.has('shade') && pleasant(c) && v.needs.curiosity > 30 ? 5 + v.needs.curiosity * 0.5 : 0) },
  { actionId: 'watch_water', score: (v, c) => (c.present.has('water') && v.needs.curiosity > 30 ? 4 + v.needs.curiosity * 0.45 : 0) },
  { actionId: 'sit_bench', score: (v, c) => (c.present.has('seat') && v.needs.energy < 65 ? (70 - v.needs.energy) * 0.9 : 0) },
  { actionId: 'draw_water', score: (_v, c) => (c.present.has('water_point') ? 3 : 0) },
  { actionId: 'browse_market', score: (v, c) => (c.present.has('market') && v.needs.social < 75 ? (80 - v.needs.social) * 0.4 : 0) },
  { actionId: 'tend_animals', score: (v, c) => (c.present.has('animal') && v.needs.social < 75 ? (80 - v.needs.social) * 0.45 : 0) },
  { actionId: 'admire', score: (v, c) => (c.present.has('monument') && v.needs.curiosity > 20 ? 3 + v.needs.curiosity * 0.25 : 0) },
  { actionId: 'forage', score: (v) => (v.count('berries') < 3 ? 6 : 0) },
  { actionId: 'clear_stump', score: (v) => (v.count('wood') < 10 ? 3 : 0) },
  // Spare wood goes on the fire, so woodcutting never stalls on full arms.
  { actionId: 'campfire', score: (v, c) => (v.count('wood') >= 6 && !c.siteNeeds.has('wood') && c.sim.weather.effects.firesAllowed ? (c.sim.clock.phase === 'day' ? 12 : 35) : 0) },
  { actionId: 'celebrate', score: (v) => (v.needs.social > 80 ? 4 : 1) },
];

/**
 * Scripted life that costs nothing: at a set interval, idle villagers who are not busy with real
 * work pick something sensible from the same catalogue the director uses, by scoring their needs
 * plus seeded randomness. It submits through the world's single intent entry point with source
 * `autonomy`, so it obeys every protection and lock the director does.
 */
export class AutonomyPlanner {
  private readonly sim: SimServices;
  private readonly options: readonly AutonomyOption[];
  private readonly submit: (intent: Intent) => IntentResult;
  private readonly treeCount: () => number;
  private readonly treeTarget: () => number;
  private enabledFlag: boolean;
  private interval: number;
  private nextRunMs: number;

  constructor(deps: {
    sim: SimServices;
    submit: (intent: Intent) => IntentResult;
    treeCount: () => number;
    treeTarget: () => number;
    options?: readonly AutonomyOption[];
    state?: AutonomyState;
  }) {
    this.sim = deps.sim;
    this.submit = deps.submit;
    this.treeCount = deps.treeCount;
    this.treeTarget = deps.treeTarget;
    this.options = deps.options ?? DEFAULT_AUTONOMY_OPTIONS;
    this.enabledFlag = deps.state?.enabled ?? true;
    this.interval = deps.state?.intervalMs ?? 1500;
    this.nextRunMs = deps.state?.nextRunMs ?? 0;
  }

  get enabled(): boolean {
    return this.enabledFlag;
  }

  setEnabled(enabled: boolean): void {
    this.enabledFlag = enabled;
  }

  get intervalMs(): number {
    return this.interval;
  }

  setIntervalMs(ms: number): void {
    if (!(ms > 0)) throw new Error('The autonomy interval must be positive.');
    this.interval = ms;
    this.nextRunMs = Math.min(this.nextRunMs, this.sim.clock.timeMs + ms);
  }

  get state(): AutonomyState {
    return { enabled: this.enabledFlag, intervalMs: this.interval, nextRunMs: this.nextRunMs };
  }

  update(now: number): void {
    if (now < this.nextRunMs) return;
    this.nextRunMs = now + this.interval;
    if (!this.enabledFlag) return;
    const ctx = this.context();
    for (const villager of this.sim.villagers.values()) {
      if (villager.task !== null || villager.lock !== null) continue;
      // Not everyone at once: staggered starts look alive rather than drilled.
      if (!this.sim.rng.chance(0.6)) continue;
      this.choose(villager, ctx);
    }
  }

  /** Tries the most wanted options in a weighted-random order until one is accepted. */
  private choose(villager: Villager, ctx: AutonomyContext): void {
    const storm = this.sim.weather.effects.seekShelter;
    let pool = this.options.filter((o) => !storm || o.indoor === true).map((o) => ({ o, s: o.score(villager, ctx) })).filter((e) => e.s > 0);
    for (let attempt = 0; attempt < 3 && pool.length > 0; attempt++) {
      // Squaring sharpens preferences while still leaving the odd surprise.
      const pick = this.sim.rng.weighted(pool, (e) => e.s * e.s);
      if (pick === undefined) return;
      const targets = pick.o.targets?.(villager, ctx) ?? [pick.o.target?.(villager, ctx) ?? { type: 'none' as const }];
      for (const target of targets) {
        const result = this.submit({ villagerId: villager.id, actionId: pick.o.actionId, target, source: 'autonomy' });
        if (result.accepted) return;
      }
      pool = pool.filter((e) => e !== pick);
    }
  }

  private context(): AutonomyContext {
    const sim = this.sim;
    const lacking: Record<string, number> = {};
    let readySites = 0;
    for (const f of sim.construction.openSites()) {
      const missing = sim.construction.missing(f);
      if (Object.keys(missing).length === 0) readySites++;
      for (const [k, n] of Object.entries(missing)) lacking[k] = (lacking[k] ?? 0) + n;
    }
    const shortfall: Record<string, number> = {};
    for (const [k, n] of Object.entries(lacking)) {
      let carried = 0;
      for (const v of sim.villagers.values()) carried += v.count(k);
      // What a storehouse holds is as good as carried: builders fetch it rather than gather more.
      if (n > carried + sim.stock.total(k)) shortfall[k] = n - carried - sim.stock.total(k);
    }
    const stocked = new Set<string>();
    for (const k of Object.keys(lacking)) if (sim.stock.total(k) > 0) stocked.add(k);
    let sowable = 0;
    let ripe = 0;
    const g = sim.grid;
    const present = new Set<string>();
    const quarries: Feature[] = [];
    if (sim.animals.count > 0) present.add('animal');
    for (let i = 0; i < g.size; i++) {
      if (g.waterAtIndex(i) > 0) present.add('water');
      const f = g.featureAtIndex(i);
      if (f !== undefined) {
        const kind = sim.kinds.features.get(f.kind);
        if (kind !== undefined) for (const t of kind.tags) present.add(t);
        if (kind !== undefined && hasTag(kind, 'harvestable')) ripe++;
        if (kind !== undefined && hasTag(kind, 'quarry') && f.y * g.width + f.x === i) quarries.push(f);
        continue;
      }
      const p = g.pointOf(i);
      if (sim.kinds.ground.get(g.groundAt(p.x, p.y))?.farmland === true) sowable++;
    }
    return {
      sim,
      shortfall,
      siteNeeds: new Set(Object.keys(lacking)),
      present,
      quarries,
      stocked,
      storehouses: sim.stock.storehouses().length,
      readySites,
      sowable,
      ripe,
      treeCount: this.treeCount(),
      treeTarget: this.treeTarget(),
      partnerFor(villager) {
        let best: Villager | undefined;
        let bestD = Infinity;
        for (const other of sim.villagers.values()) {
          if (other === villager || other.task !== null || other.lock !== null) continue;
          const d = chebyshev(villager.position, other.position);
          if (d <= CHAT_RADIUS && d < bestD) {
            best = other;
            bestD = d;
          }
        }
        return best;
      },
    };
  }
}
