import { chebyshev } from '../core/geometry.js';
import { hasTag } from '../world/kinds.js';
import { nearbyCampfires } from '../actions/campfires.js';
import type { Intent, IntentResult, IntentTarget } from '../actions/action-types.js';
import type { SimServices } from '../actions/sim-services.js';
import type { Villager } from '../villagers/villager.js';
import { bagIsFull, storeLoad } from '../villagers/baggage.js';
import type { Feature } from '../world/tile-grid.js';
import { allocateSiteWork, blockedReason, workOrder, type CurrentJob, type Worker } from './site-work.js';

/** What scoring functions may consult. */
export interface AutonomyContext {
  readonly sim: SimServices;
  readonly treeCount: number;
  /** Size the woods should hover around. */
  readonly treeTarget: number;
  /** The nearest idle, free villager within chatting distance, if any. */
  partnerFor(villager: Villager): Villager | undefined;
  /** Materials open sites lack at all (some villager may already carry them). */
  readonly siteNeeds: ReadonlySet<string>;
  /** Tags of every feature on the map, plus `water` and `animal`: what a pastime could be had with. */
  readonly present: ReadonlySet<string>;
  /** Working quarries, in tile order. */
  readonly quarries: readonly Feature[];
  /** Finished storehouses in the village. */
  readonly storehouses: number;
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
  /** Still chosen in a storm (resting and sheltering); outdoor work pauses. */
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
  // Nothing better to do and arms full: put the surplus in a storehouse, where builders draw on it.
  { actionId: 'store', score: (v, c) => (c.storehouses > 0 && storeLoad(c.sim, v).length > 0 ? (bagIsFull(v, c.sim.kinds) ? 85 : 32) : 0) },
  // Farming is a pastime: crops are grown for the pleasure of it, and nothing waits on what they give.
  { actionId: 'harvest', score: (_v, c) => (c.ripe > 0 ? 40 : 0) },
  { actionId: 'sow', score: (_v, c) => (c.sowable > 0 ? 32 : 0) },
  {
    actionId: 'chat',
    score: (v, c) => (v.needs.social < 55 && c.partnerFor(v) !== undefined ? 75 - v.needs.social : 0),
    target: (v, c) => {
      const partner = c.partnerFor(v);
      return partner === undefined ? { type: 'none' } : { type: 'villager', villagerId: partner.id };
    },
  },
  { actionId: 'wander', score: (v) => 8 + v.needs.curiosity * 0.35 },
  { actionId: 'fish', score: (v) => 5 + v.needs.curiosity * 0.2 },
  { actionId: 'chop_tree', score: idleChopScore },
  // Only while the woods are short of their size: nothing else holds planting back, so it stops at the target.
  { actionId: 'plant_sapling', score: (_v, c) => (forestPressure(c) < 0 ? Math.max(2, Math.min(45, -forestPressure(c) * 220)) : 0) },
  // Rocks do not grow back, so villagers only keep a little stone on hand.
  { actionId: 'gather_stone', score: (v, c) => (c.siteNeeds.has('stone') || v.count('stone') >= 2 ? 0 : 5), targets: stoneTargets },
  // Pastimes, each only where a fitting place exists on the map (the world checks it is within reach):
  // the curious read under a tree or watch the water, the tired sit on a bench.
  { actionId: 'read', score: (v, c) => (c.present.has('shade') && pleasant(c) && v.needs.curiosity > 30 ? 5 + v.needs.curiosity * 0.5 : 0) },
  { actionId: 'watch_water', score: (v, c) => (c.present.has('water') && v.needs.curiosity > 30 ? 4 + v.needs.curiosity * 0.45 : 0) },
  { actionId: 'sit_bench', score: (v, c) => (c.present.has('seat') && v.needs.energy < 65 ? (70 - v.needs.energy) * 0.9 : 0) },
  { actionId: 'draw_water', score: (_v, c) => (c.present.has('water_point') ? 3 : 0) },
  { actionId: 'browse_market', score: (v, c) => (c.present.has('market') && v.needs.social < 75 ? (80 - v.needs.social) * 0.4 : 0) },
  { actionId: 'tend_animals', score: (v, c) => (c.present.has('animal') && v.needs.social < 75 ? (80 - v.needs.social) * 0.45 : 0) },
  { actionId: 'admire', score: (v, c) => (c.present.has('monument') && v.needs.curiosity > 20 ? 3 + v.needs.curiosity * 0.25 : 0) },
  { actionId: 'forage', score: () => 6 },
  { actionId: 'clear_stump', score: (v) => (v.count('wood') < 10 ? 3 : 0) },
  // Spare wood goes on the fire, so woodcutting never stalls on full arms.
  { actionId: 'campfire', score: (v, c) => (c.sim.weather.effects.firesAllowed && ((c.present.has('fire') && nearbyCampfires(c.sim, v).length > 0) || (v.count('wood') >= 6 && !c.siteNeeds.has('wood'))) ? (c.sim.clock.phase === 'dusk' || c.sim.clock.phase === 'night' ? 35 : 12) : 0) },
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
    // Work for open sites comes first and is given to every idle free villager at once; whoever got none lives as before.
    this.assignSiteWork();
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
    const storage = pool.find(({ o }) => o.actionId === 'store');
    if (storage && pool.every(({ s }) => s <= storage.s)) {
      if (this.submit({ villagerId: villager.id, actionId: 'store', source: 'autonomy' }).accepted) return;
      pool = pool.filter((entry) => entry !== storage);
    }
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
    const siteNeeds = new Set(sim.construction.openSites().flatMap((site) => Object.keys(sim.construction.missing(site))));
    let sowable = 0;
    let ripe = 0;
    const g = sim.grid;
    const present = new Set<string>();
    const quarries: Feature[] = [];
    if (sim.animals.hasDomesticAnimals()) present.add('animal');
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
      siteNeeds,
      present,
      quarries,
      storehouses: sim.stock.storehouses().length,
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

  // ---- Construction work: fetching, gathering, hauling and building for open sites ----------

  /** Gives each idle free villager its share of the sites' work and submits it. */
  private assignSiteWork(): void {
    const sim = this.sim;
    if (sim.weather.effects.seekShelter) return;
    const open = sim.construction.openSites();
    if (open.length === 0) return;
    const sites = workOrder(open.map((f) => ({ id: f.id, placementId: f.site?.placementId ?? '', isMine: isMineSite(sim, f), missing: sim.construction.missing(f) })));
    const workers: Worker[] = [];
    for (const v of [...sim.villagers.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      if (v.lock !== null || (v.task !== null && v.task.source !== 'autonomy')) continue;
      // The tired rest first; scripted life sends them to bed.
      const idle = v.task === null && v.needs.energy >= TIRED;
      workers.push({ id: v.id, carrying: { ...v.inventory }, idle, job: currentJob(v) });
    }
    const stock: Record<string, number> = {};
    for (const site of sites) for (const item of Object.keys(site.missing)) stock[item] = sim.stock.total(item);
    const sources = materialSources(sim);
    const jobs = allocateSiteWork({
      sites,
      workers,
      stock,
      carryLimit: (item) => sim.kinds.items.get(item)?.carryLimit ?? Infinity,
      obtainable: (item) => sources.has(item),
    });
    for (const [villagerId, job] of jobs) {
      const v = sim.villagers.get(villagerId);
      if (v === undefined) continue;
      const tries: { actionId: string; target: IntentTarget }[] =
        job.kind === 'gather'
          ? gatherTargets(sim, v, job.item).map((target) => ({ actionId: SUPPLY_ACTIONS[job.item] ?? 'wander', target }))
          : [{ actionId: 'construct', target: { type: 'feature', featureId: job.siteId } }];
      for (const t of tries) if (this.submit({ villagerId, actionId: t.actionId, target: t.target, source: 'autonomy' }).accepted) break;
    }
  }
}

/** Below this energy a villager is left to rest rather than given site work. */
const TIRED = 25;
/** The feature tag each material is gathered from. */
const SOURCE_TAGS: Readonly<Record<string, string>> = { wood: 'choppable', stone: 'quarryable' };

function isMineSite(sim: SimServices, f: Feature): boolean {
  const becomes = f.site?.becomes;
  return becomes !== undefined && 'feature' in becomes && sim.kinds.features.get(becomes.feature)?.tags.includes('quarry') === true;
}

/** What a villager's autonomy task is doing for the sites, if anything. */
function currentJob(v: Villager): CurrentJob {
  const task = v.task;
  if (task === null) return null;
  if (task.actionId === 'construct' && task.target.featureId !== null) return { kind: 'site', siteId: task.target.featureId };
  for (const [item, actionId] of Object.entries(SUPPLY_ACTIONS)) if (task.actionId === actionId) return { kind: 'gather', item };
  return null;
}

/** Materials villagers can gather right now: there is something standing to gather each from. */
export function materialSources(sim: SimServices): Set<string> {
  const out = new Set<string>();
  for (const f of sim.grid.allFeatures()) {
    if (f.site !== undefined) continue;
    const kind = sim.kinds.features.get(f.kind);
    if (kind === undefined) continue;
    for (const [item, tag] of Object.entries(SOURCE_TAGS)) if (hasTag(kind, tag) && canGatherFrom(sim, f)) out.add(item);
  }
  return out;
}

/** Why a site cannot progress (a material the village neither holds nor can gather), or null. */
export function siteBlockedReason(sim: SimServices, f: Feature, held: Readonly<Record<string, number>>, sources: ReadonlySet<string>): string | null {
  if (f.site === undefined) return null;
  const mineUnderway = sim.construction.openSites().some((s) => isMineSite(sim, s));
  return blockedReason(sim.construction.missing(f), held, (item) => sources.has(item), mineUnderway);
}

/**
 * Where to gather a material, nearest first: for stone a mine or quarry (endless, shared by any
 * number), and rocks only when there is none; for wood the nearest trees.
 */
function gatherTargets(sim: SimServices, v: Villager, item: string): IntentTarget[] {
  const tag = SOURCE_TAGS[item];
  if (tag === undefined) return [{ type: 'none' }];
  const near = (fs: Feature[]): Feature[] => fs.sort((a, b) => chebyshev(v.position, a) - chebyshev(v.position, b) || (a.id < b.id ? -1 : 1));
  const candidates = sim.grid.allFeatures().filter((f) => f.site === undefined && sim.kinds.features.get(f.kind)?.tags.includes(tag) === true && canGatherFrom(sim, f));
  const endless = candidates.filter((f) => sim.kinds.features.get(f.kind)?.harvest?.endless === true);
  const picked = item === 'stone' && endless.length > 0 ? [...near(endless), ...near(candidates.filter((f) => !endless.includes(f)))] : near(candidates);
  return picked.map((f): IntentTarget => ({ type: 'feature', featureId: f.id }));
}

function canGatherFrom(sim: SimServices, feature: Feature): boolean {
  return sim.kinds.features.get(feature.kind)?.harvest?.endless === true
    || sim.protection.reasonIfProtected(feature.x, feature.y, 'autonomy') === null;
}
