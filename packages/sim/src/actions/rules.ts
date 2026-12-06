import { formatPoint } from '../core/geometry.js';
import { Registry } from '../core/registry.js';
import { NEED_IDS, type NeedId } from '../villagers/villager.js';
import type { Feature, Placer } from '../world/tile-grid.js';
import type { RuleParams } from './action-types.js';
import type { ActionContext, SimServices } from './sim-services.js';

/** A named check used in action preconditions. Returns why it fails, or null when it passes. */
export interface ConditionRule {
  readonly id: string;
  /** Short phrase for the LLM catalogue, e.g. "energy below 30". */
  describe(params: RuleParams): string;
  check(ctx: ActionContext, params: RuleParams): string | null;
}

/** A named change applied when an action completes. Returns a short note for the summary ("+3 wood"), or null. */
export interface EffectRule {
  readonly id: string;
  apply(ctx: ActionContext, params: RuleParams): string | null;
}

/** A named test of a target tile, e.g. "water" or "plantable". */
export interface TileRule {
  readonly id: string;
  readonly describe: string;
  check(sim: SimServices, x: number, y: number, by: Placer): string | null;
}

export interface RuleRegistries {
  readonly conditions: Registry<ConditionRule>;
  readonly effects: Registry<EffectRule>;
  readonly tiles: Registry<TileRule>;
}

export function num(params: RuleParams | undefined, key: string, fallback = 0): number {
  const v = params?.[key];
  return typeof v === 'number' ? v : fallback;
}

export function str(params: RuleParams | undefined, key: string, fallback = ''): string {
  const v = params?.[key];
  return typeof v === 'string' ? v : fallback;
}

export function targetFeature(ctx: ActionContext): Feature | undefined {
  return ctx.target.featureId === null ? undefined : ctx.sim.grid.featureById(ctx.target.featureId);
}

function needArgs(params: RuleParams | undefined): [NeedId, number][] {
  return NEED_IDS.filter((n) => typeof params?.[n] === 'number').map((n) => [n, num(params, n)]);
}

function itemList(params: RuleParams | undefined): string[] {
  return str(params, 'items')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

const CONDITIONS: readonly ConditionRule[] = [
  {
    id: 'night',
    describe: () => 'it is night',
    check: (ctx) => (ctx.sim.clock.isNight ? null : 'it is not night yet'),
  },
  {
    id: 'needBelow',
    describe: (p) => `${str(p, 'need')} below ${num(p, 'value')}`,
    check: (ctx, p) => {
      const need = str(p, 'need') as NeedId;
      const value = ctx.villager.needs[need];
      return value < num(p, 'value') ? null : `${ctx.villager.name}'s ${need} is ${Math.round(value)}, not below ${num(p, 'value')}`;
    },
  },
  {
    id: 'canCarryHarvest',
    describe: () => 'room to carry what it yields',
    check: (ctx) => {
      const f = targetFeature(ctx);
      const harvest = f === undefined ? undefined : ctx.sim.kinds.features.get(f.kind)?.harvest;
      if (harvest === undefined) return null;
      const limit = ctx.sim.kinds.items.get(harvest.item)?.carryLimit ?? Infinity;
      return ctx.villager.count(harvest.item) < limit ? null : `${ctx.villager.name} cannot carry more ${harvest.item}`;
    },
  },
  {
    id: 'canCarry',
    describe: (p) => `room to carry ${str(p, 'item')}`,
    check: (ctx, p) => {
      const item = str(p, 'item');
      const limit = ctx.sim.kinds.items.get(item)?.carryLimit ?? Infinity;
      return ctx.villager.count(item) < limit ? null : `${ctx.villager.name} cannot carry more ${item}`;
    },
  },
  {
    id: 'hasAny',
    describe: (p) => `carrying ${itemList(p).join(' or ')}`,
    check: (ctx, p) => (itemList(p).some((i) => ctx.villager.count(i) > 0) ? null : `${ctx.villager.name} has no ${itemList(p).join(' or ')}`),
  },
  {
    id: 'canContribute',
    describe: () => 'carrying what a site lacks, or a site with all its materials',
    check: (ctx) => {
      const f = targetFeature(ctx);
      if (f?.site === undefined) return 'that is not a construction site';
      const missing = ctx.sim.construction.missing(f);
      const items = Object.keys(missing);
      if (items.length === 0 || items.some((i) => ctx.villager.count(i) > 0)) return null;
      return `the site at ${formatPoint(f)} still needs ${items.map((i) => `${missing[i]} ${i}`).join(', ')}, and ${ctx.villager.name} carries none of it`;
    },
  },
  {
    id: 'firesAllowed',
    describe: () => 'no rain or storm',
    check: (ctx) => (ctx.sim.weather.effects.firesAllowed ? null : `no fire will light in the ${ctx.sim.weather.kind}`),
  },
  {
    // Damming or undamming moves water far from the dam. Refuse if that would wet or dry a tile
    // the user protected; the user's own commands may still do it.
    id: 'waterSparesProtected',
    describe: () => 'the change in water must not reach anything the user protected',
    check: (ctx, p) => {
      if (ctx.source === 'user' || ctx.target.focus === null) return null;
      const { grid, editor, protection } = ctx.sim;
      const at = grid.index(ctx.target.focus.x, ctx.target.focus.y);
      const becomes = str(p, 'becomes');
      const preview = editor.previewWater(new Map([[at, becomes === '' ? null : becomes]]));
      const now = grid.waterArray();
      for (let i = 0; i < grid.size; i++) {
        if ((preview.depth[i] as number) === (now[i] as number)) continue;
        const q = grid.pointOf(i);
        const why = protection.reasonIfProtected(q.x, q.y, ctx.source);
        if (why !== null) return `it would change the water at ${formatPoint(q)}, and ${why}`;
      }
      return null;
    },
  },
];

const EFFECTS: readonly EffectRule[] = [
  {
    id: 'needs',
    apply: (ctx, p) => {
      for (const [need, delta] of needArgs(p)) ctx.villager.changeNeed(need, delta);
      return null;
    },
  },
  {
    id: 'partnerNeeds',
    apply: (ctx, p) => {
      const partner = ctx.target.villagerId === null ? undefined : ctx.sim.villagers.get(ctx.target.villagerId);
      if (partner !== undefined) for (const [need, delta] of needArgs(p)) partner.changeNeed(need, delta);
      return null;
    },
  },
  {
    id: 'harvestTarget',
    apply: (ctx) => {
      const f = targetFeature(ctx);
      const harvest = f === undefined ? undefined : ctx.sim.kinds.features.get(f.kind)?.harvest;
      if (f === undefined || harvest === undefined) return null;
      const limit = ctx.sim.kinds.items.get(harvest.item)?.carryLimit ?? Infinity;
      const got = ctx.villager.adjust(harvest.item, harvest.amount, limit);
      const notes = [`+${got} ${harvest.item}`];
      for (const extra of harvest.extra ?? []) {
        const more = ctx.villager.adjust(extra.item, extra.amount, ctx.sim.kinds.items.get(extra.item)?.carryLimit ?? Infinity);
        if (more > 0) notes.push(`+${more} ${extra.item}`);
      }
      f.usesLeft -= 1;
      if (f.usesLeft <= 0) ctx.sim.editor.changeFeature(f, harvest.leaves, ctx.source);
      else ctx.sim.editor.noteUsed(f, ctx.source);
      return notes.join(', ');
    },
  },
  {
    id: 'placeFeature',
    apply: (ctx, p) => {
      const focus = ctx.target.focus;
      if (focus === null) return null;
      ctx.sim.editor.placeFeature(focus.x, focus.y, str(p, 'kind'), ctx.source);
      return null;
    },
  },
  {
    id: 'buildSite',
    apply: (ctx) => {
      const f = targetFeature(ctx);
      return f === undefined ? null : ctx.sim.construction.contribute(f, ctx.villager, ctx.action.durationMs);
    },
  },
  {
    id: 'removeTarget',
    apply: (ctx) => {
      const f = targetFeature(ctx);
      if (f !== undefined) ctx.sim.editor.changeFeature(f, null, ctx.source);
      return null;
    },
  },
  {
    id: 'addItem',
    apply: (ctx, p) => {
      const item = str(p, 'item');
      if (!ctx.sim.rng.chance(num(p, 'chance', 1))) return `no ${item} this time`;
      const limit = ctx.sim.kinds.items.get(item)?.carryLimit ?? Infinity;
      const got = ctx.villager.adjust(item, num(p, 'amount', 1), limit);
      return got > 0 ? `+${got} ${item}` : null;
    },
  },
  {
    id: 'eat',
    apply: (ctx, p) => {
      const item = itemList(p).find((i) => ctx.villager.count(i) > 0);
      if (item === undefined) return null;
      ctx.villager.adjust(item, -1, Infinity);
      ctx.villager.changeNeed('energy', num(p, 'energy', 20));
      return `ate ${item}`;
    },
  },
];

const TILE_RULES: readonly TileRule[] = [
  {
    id: 'walkable',
    describe: 'a tile a villager can stand on',
    check: (sim, x, y) => (sim.walk.isWalkable(x, y) ? null : `tile ${formatPoint({ x, y })} cannot be walked on`),
  },
  {
    id: 'water',
    describe: 'a tile with water',
    check: (sim, x, y) => (sim.grid.waterAt(x, y) > 0 ? null : `there is no water at ${formatPoint({ x, y })}`),
  },
  {
    id: 'plantable',
    describe: 'an empty, dry, fertile tile',
    check: (sim, x, y) => {
      const where = formatPoint({ x, y });
      if (sim.grid.featureAt(x, y) !== undefined) return `tile ${where} is already occupied`;
      if (sim.grid.waterAt(x, y) > 0) return `tile ${where} is under water`;
      if (sim.kinds.ground.get(sim.grid.groundAt(x, y))?.fertile !== true) return `nothing grows on the ${sim.grid.groundAt(x, y)} at ${where}`;
      return null;
    },
  },
  {
    id: 'sowable',
    describe: 'an empty tile of tilled soil',
    check: (sim, x, y) => {
      const where = formatPoint({ x, y });
      if (sim.kinds.ground.get(sim.grid.groundAt(x, y))?.farmland !== true) return `${where} is not tilled soil`;
      if (sim.grid.featureAt(x, y) !== undefined) return `${where} is already sown or occupied`;
      if (sim.grid.waterAt(x, y) > 0) return `${where} is under water`;
      return null;
    },
  },
  {
    id: 'damable',
    describe: 'an empty tile with water',
    check: (sim, x, y) => {
      const where = formatPoint({ x, y });
      if (sim.grid.waterAt(x, y) === 0) return `there is no water to dam at ${where}`;
      if (sim.grid.featureAt(x, y) !== undefined) return `tile ${where} is already occupied`;
      return null;
    },
  },
];

/** Fresh registries of the built-in rules. */
export function createDefaultRules(): RuleRegistries {
  return {
    conditions: new Registry('condition rule', CONDITIONS),
    effects: new Registry('effect rule', EFFECTS),
    tiles: new Registry('tile rule', TILE_RULES),
  };
}
