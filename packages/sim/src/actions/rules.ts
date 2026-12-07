import { CART_LIMIT, cartAmount, gatherMaterial, parkCart } from '../villagers/cart.js';
import { storeLoad } from '../villagers/baggage.js';
import { formatPoint, type Point } from '../core/geometry.js';
import { Registry } from '../core/registry.js';
import { NEED_IDS, type NeedId, type TaskTarget } from '../villagers/villager.js';
import type { Feature, Placer } from '../world/tile-grid.js';
import { treeRoomView, whatTreeWouldCover } from '../world/tree-room.js';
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

/**
 * A named test of the tile a villager stands on while performing ("open ground", "bank"). Unlike a
 * `TileRule` it sees the target too, since some places are relative to it (a shelter's entrance).
 */
export interface PlaceRule {
  readonly id: string;
  readonly describe: string;
  /** Why the villager may not perform from `at`, or null when it may. */
  check(sim: SimServices, at: Point, target: TaskTarget): string | null;
}

export interface RuleRegistries {
  readonly conditions: Registry<ConditionRule>;
  readonly effects: Registry<EffectRule>;
  readonly tiles: Registry<TileRule>;
  readonly places: Registry<PlaceRule>;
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
      if (ctx.villager.cart !== undefined && gatherMaterial(ctx.action.id) === harvest.item) {
        return cartAmount(ctx.villager.cart) < CART_LIMIT ? null : 'the cart is full';
      }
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
      // A storehouse that holds some of it will do: the villager fetches it on the way.
      if (ctx.action.fetchesFromStore === true && ctx.sim.construction.fetchPlan(ctx.villager, f) !== null) return null;
      return `the site at ${formatPoint(f)} still needs ${items.map((i) => `${missing[i]} ${i}`).join(', ')}, and ${ctx.villager.name} carries none of it`;
    },
  },
  {
    id: 'daytime',
    describe: () => 'daytime',
    check: (ctx) => (ctx.sim.clock.phase === 'day' ? null : 'it is not daytime'),
  },
  {
    id: 'fairWeather',
    describe: () => 'no rain or storm',
    check: (ctx) => (ctx.sim.weather.kind === 'rain' || ctx.sim.weather.kind === 'storm' ? `it is ${ctx.sim.weather.kind === 'rain' ? 'raining' : 'storming'}` : null),
  },
  {
    id: 'hasSurplus',
    describe: () => 'carrying items to put away',
    check: (ctx) => (ctx.villager.cart !== undefined || storeLoad(ctx.sim, ctx.villager).length > 0) ? null : `${ctx.villager.name} has nothing to put away`,
  },
  {
    id: 'firesAllowed',
    describe: () => 'no rain or storm',
    check: (ctx) => (ctx.sim.weather.effects.firesAllowed ? null : `no fire will light in the ${ctx.sim.weather.kind}`),
  },
  {
    // Taking a dam down moves water. Refuse if that would wet or dry a tile the user protected;
    // the user's own commands may still do it. A dam is one structure, so the preview removes every tile of it.
    id: 'waterSparesProtected',
    describe: () => 'the change in water must not reach anything the user protected',
    check: (ctx, p) => {
      if (ctx.source === 'user' || ctx.target.focus === null) return null;
      const { grid, editor, protection } = ctx.sim;
      const focus = ctx.target.focus;
      const becomes = str(p, 'becomes');
      const overrides = new Map<number, string | null>();
      if (becomes === '') {
        const feature = grid.featureAt(focus.x, focus.y);
        const group = feature?.dam?.group;
        const tiles = group === undefined ? (feature === undefined ? [] : [feature]) : grid.allFeatures().filter((other) => other.dam?.group === group);
        for (const tile of tiles) overrides.set(grid.index(tile.x, tile.y), null);
        if (overrides.size === 0) overrides.set(grid.index(focus.x, focus.y), null);
      } else {
        overrides.set(grid.index(focus.x, focus.y), becomes);
      }
      const preview = editor.previewWater(overrides);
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
  {
    id: 'damCanBeBuilt',
    describe: () => 'a stone dam can be laid across the water here',
    check: (ctx) => {
      if (ctx.target.focus === null) return 'nowhere to put a dam';
      const source = ctx.source === 'autonomy' ? 'director' : ctx.source;
      const preview = ctx.sim.previewPlacement({ placeable: 'dam', at: ctx.target.focus, source });
      return preview.ok ? null : preview.reason;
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
    apply: (ctx, params) => {
      const f = targetFeature(ctx);
      const harvest = f === undefined ? undefined : ctx.sim.kinds.features.get(f.kind)?.harvest;
      if (f === undefined || harvest === undefined) return null;
      const notes: string[] = [];
      if (params.discard !== true) {
        const limit = ctx.sim.kinds.items.get(harvest.item)?.carryLimit ?? Infinity;
        const cart = gatherMaterial(ctx.action.id) === harvest.item ? ctx.villager.cart : undefined;
        const got = cart === undefined
          ? ctx.villager.adjust(harvest.item, harvest.amount, limit)
          : Math.min(harvest.amount, Math.max(0, CART_LIMIT - cartAmount(cart)));
        if (cart !== undefined) cart.cartLoad = { ...cart.cartLoad, [harvest.item]: (cart.cartLoad?.[harvest.item] ?? 0) + got };
        notes.push(`+${got} ${harvest.item}`);
        for (const extra of harvest.extra ?? []) {
          const more = ctx.villager.adjust(extra.item, extra.amount, ctx.sim.kinds.items.get(extra.item)?.carryLimit ?? Infinity);
          if (more > 0) notes.push(`+${more} ${extra.item}`);
        }
      }
      // A quarry is never used up; everything else counts down towards what it leaves behind.
      if (harvest.endless === true) return notes.length === 0 ? null : notes.join(', ');
      f.usesLeft -= 1;
      if (f.usesLeft <= 0) ctx.sim.editor.changeFeature(f, harvest.leaves, ctx.source);
      else ctx.sim.editor.noteUsed(f, ctx.source);
      return notes.length === 0 ? null : notes.join(', ');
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
    // Keep materials that open sites still need.
    id: 'storeSurplus',
    apply: (ctx) => {
      const f = targetFeature(ctx);
      if (f === undefined || f.site !== undefined) return null;
      const cart = ctx.villager.cart;
      const moved: Record<string, number> = { ...cart?.cartLoad };
      for (const [item, n] of storeLoad(ctx.sim, ctx.villager)) {
        ctx.villager.adjust(item, -n, Infinity);
        moved[item] = (moved[item] ?? 0) + n;
      }
      if (cart !== undefined) cart.cartLoad = {};
      ctx.sim.stock.deposit(f, moved);
      parkCart(ctx.sim, ctx.villager, f);
      const text = Object.entries(moved).map(([item, n]) => `${n} ${item}`);
      return text.length === 0 ? null : `stored ${text.join(', ')}`;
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
    id: 'placeDam',
    apply: (ctx) => {
      if (ctx.target.focus === null) return 'nowhere to put a dam';
      const source = ctx.source === 'autonomy' ? 'director' : ctx.source;
      const result = ctx.sim.place({ placeable: 'dam', at: ctx.target.focus, source });
      return result.ok ? null : (result.reason ?? 'the dam could not be laid');
    },
  },
  {
    // One tile names the whole dam. The wood comes back one per tile, up to what the villager can carry.
    id: 'removeDam',
    apply: (ctx) => {
      const focus = ctx.target.focus;
      if (focus === null) return null;
      const { grid, editor, kinds } = ctx.sim;
      const feature = grid.featureAt(focus.x, focus.y);
      if (feature === undefined) return null;
      const group = feature.dam?.group;
      const doomed = [...(group === undefined ? [feature] : grid.allFeatures().filter((other) => other.dam?.group === group))];
      const by = ctx.source === 'autonomy' ? 'director' : ctx.source;
      for (const tile of doomed) editor.changeFeature(tile, null, by);
      const item = 'wood';
      const limit = kinds.items.get(item)?.carryLimit ?? Infinity;
      const got = ctx.villager.adjust(item, doomed.length, limit);
      return got > 0 ? `+${got} wood` : null;
    },
  },
  {
    id: 'addItem',
    apply: (ctx, p) => {
      const item = str(p, 'item');
      const chance = num(p, 'chance', 1);
      if (chance < 1 && !ctx.sim.rng.chance(chance)) return `no ${item} this time`;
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
    describe: 'an empty, dry, fertile tile with room for a tree clear of roads and buildings',
    check: (sim, x, y) => {
      const where = formatPoint({ x, y });
      if (sim.grid.featureAt(x, y) !== undefined || sim.grid.cartOccupies({ x, y })) return `tile ${where} is already occupied`;
      if (sim.grid.waterAt(x, y) > 0) return `tile ${where} is under water`;
      if (sim.kinds.ground.get(sim.grid.groundAt(x, y))?.fertile !== true) return `nothing grows on the ${sim.grid.groundAt(x, y)} at ${where}`;
      const covered = whatTreeWouldCover(treeRoomView(sim.grid, sim.kinds), x, y);
      return covered === null ? null : `a tree at ${where} would grow over ${covered.label} at ${formatPoint(covered)}`;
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
    describe: 'a water tile for a dam',
    check: (sim, x, y) => {
      const where = formatPoint({ x, y });
      if (sim.grid.waterAt(x, y) === 0) return `there is no water to dam at ${where}`;
      const feature = sim.grid.featureAt(x, y);
      if (feature !== undefined && feature.kind !== 'dam') return `tile ${where} is already occupied`;
      return null;
    },
  },
];

/** A feature on the tile that carries walkers over water (a bridge). */
function onBridge(sim: SimServices, at: Point): boolean {
  const f = sim.grid.featureAt(at.x, at.y);
  return f !== undefined && sim.kinds.features.get(f.kind)?.crossesWater === true;
}

/** Dry, walkable and not a bridge: a bank. A dam's dry crest counts; that is where the work is done from. */
function bankProblem(sim: SimServices, at: Point): string | null {
  const where = formatPoint(at);
  if (!sim.walk.isWalkable(at.x, at.y)) return `${where} cannot be stood on`;
  if (sim.grid.waterAt(at.x, at.y) > 0) return `${where} is under water`;
  const f = sim.grid.featureAt(at.x, at.y);
  const kind = f === undefined ? undefined : sim.kinds.features.get(f.kind);
  if (kind?.crossesWater === true) return `${where} is a ${kind.label}, not a bank`;
  return null;
}

const PLACE_RULES: readonly PlaceRule[] = [
  {
    id: 'open_ground',
    describe: 'a dry walkable tile that is not a road, bridge or tilled soil',
    check: (sim, at) => {
      const where = formatPoint(at);
      if (!sim.walk.isWalkable(at.x, at.y)) return `${where} cannot be stood on`;
      if (sim.grid.waterAt(at.x, at.y) > 0) return `${where} is under water`;
      if (onBridge(sim, at)) return `${where} is a bridge`;
      const ground = sim.grid.groundAt(at.x, at.y);
      if (ground === 'road') return `${where} is a road`;
      if (sim.kinds.ground.get(ground)?.farmland === true) return `${where} is tilled soil`;
      return null;
    },
  },
  { id: 'bank', describe: 'a dry walkable tile beside the water that is not a bridge', check: (sim, at) => bankProblem(sim, at) },
  {
    id: 'water_edge',
    describe: 'a bank, or a bridge, beside the water',
    check: (sim, at) => (sim.walk.isWalkable(at.x, at.y) && onBridge(sim, at) ? null : bankProblem(sim, at)),
  },
  {
    // The way into a building is the tile in front of its door, the middle of its south side.
    // Where that tile cannot be stood on, any tile beside the building will do.
    id: 'entrance',
    describe: "the tile in front of the building's door",
    check: (sim, at, target) => {
      const f = target.featureId === null ? undefined : sim.grid.featureById(target.featureId);
      if (f === undefined) return null;
      const door = { x: f.x + Math.floor(f.w / 2), y: f.y + f.h };
      if (!sim.walk.isWalkable(door.x, door.y) || sim.grid.waterAt(door.x, door.y) > 0) return null;
      return at.x === door.x && at.y === door.y ? null : `the door of the ${f.kind.replace(/_/g, ' ')} is at ${formatPoint(door)}`;
    },
  },
];

/** Fresh registries of the built-in rules. */
export function createDefaultRules(): RuleRegistries {
  return {
    conditions: new Registry('condition rule', CONDITIONS),
    effects: new Registry('effect rule', EFFECTS),
    tiles: new Registry('tile rule', TILE_RULES),
    places: new Registry('place rule', PLACE_RULES),
  };
}
