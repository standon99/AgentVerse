import type { Direction } from '../core/geometry.js';
import type { SimEvent } from '../events.js';
import type { World } from '../world.js';

/**
 * An oracle for the place rules, written apart from the code that enforces them: given an
 * `actionStarted` event it says whether the villager stands where the action fits and faces what
 * it works on. Used by tests that run the simulation and check every action as it starts.
 */
export type Started = Extract<SimEvent, { type: 'actionStarted' }>;

const OPPOSITE: Readonly<Record<Direction, Direction>> = { n: 's', ne: 'sw', e: 'w', se: 'nw', s: 'n', sw: 'ne', w: 'e', nw: 'se' };

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

// ---- An oracle written apart from the code under test -----------------------------------------

const inside = (p: { x: number; y: number }, r: Rect): boolean => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
const orthogonal = (p: { x: number; y: number }, r: Rect): boolean =>
  !inside(p, r) && ((p.x >= r.x && p.x < r.x + r.w && (p.y === r.y - 1 || p.y === r.y + r.h)) || (p.y >= r.y && p.y < r.y + r.h && (p.x === r.x - 1 || p.x === r.x + r.w)));
const touching = (p: { x: number; y: number }, r: Rect): boolean => !inside(p, r) && p.x >= r.x - 1 && p.x <= r.x + r.w && p.y >= r.y - 1 && p.y <= r.y + r.h;

/** The compass direction from a tile towards a rectangle's nearest tile. */
function toward(p: { x: number; y: number }, r: Rect): Direction {
  const tx = Math.min(r.x + r.w - 1, Math.max(r.x, p.x));
  const ty = Math.min(r.y + r.h - 1, Math.max(r.y, p.y));
  const dx = Math.sign(tx - p.x);
  const dy = Math.sign(ty - p.y);
  const table: Record<string, Direction> = { '0,-1': 'n', '1,-1': 'ne', '1,0': 'e', '1,1': 'se', '0,1': 's', '-1,1': 'sw', '-1,0': 'w', '-1,-1': 'nw' };
  return table[`${dx},${dy}`] ?? 's';
}

function featureRect(world: World, x: number, y: number): Rect | undefined {
  const f = world.map.featureAt(x, y);
  return f === undefined ? undefined : { x: f.x, y: f.y, w: f.w, h: f.h };
}

function tagsAt(world: World, x: number, y: number): readonly string[] {
  const f = world.map.featureAt(x, y);
  return f === undefined ? [] : (world.kinds.features.get(f.kind)?.tags ?? []);
}

function isBridge(world: World, x: number, y: number): boolean {
  const f = world.map.featureAt(x, y);
  return f !== undefined && world.kinds.features.get(f.kind)?.crossesWater === true;
}

/** Dry, not a road, a bridge or tilled soil, and nothing in the way. */
function openGround(world: World, x: number, y: number): boolean {
  const f = world.map.featureAt(x, y);
  const kind = f === undefined ? undefined : world.kinds.features.get(f.kind);
  const ground = world.kinds.ground.get(world.map.groundAt(x, y));
  return kind?.blocksMovement !== true && world.map.waterAt(x, y) === 0 && !isBridge(world, x, y) && world.map.groundAt(x, y) !== 'road' && ground?.farmland !== true;
}

/** A bank: dry and walkable, not a bridge. A dam's dry crest counts when `dam` is set: that is where the next tile is worked from. */
function bank(world: World, x: number, y: number, dam = false): boolean {
  const f = world.map.featureAt(x, y);
  const kind = f === undefined ? undefined : world.kinds.features.get(f.kind);
  if (kind?.blocksMovement === true || world.map.waterAt(x, y) > 0 || kind?.crossesWater === true) return false;
  return dam || kind?.blocksWater !== true;
}

/**
 * Says what is wrong with an action that has just started, or nothing. Every action the villager
 * performs must be done from a tile that fits it, facing what it works on.
 */
export function problem(world: World, e: Started): string | null {
  const v = world.villager(e.villagerId);
  if (v === undefined) return 'no such villager';
  const pos = { x: v.x, y: v.y };
  const at = e.target;
  const faces = (r: Rect, away = false): boolean => e.facing === (away ? OPPOSITE[toward(pos, r)] : toward(pos, r));
  const tile: Rect | null = at === null ? null : { x: at.x, y: at.y, w: 1, h: 1 };
  const feature = at === null ? undefined : featureRect(world, at.x, at.y);
  if (v.facing !== e.facing) return `event facing ${e.facing} but the villager faces ${v.facing}`;
  const where = `${e.actionId} by ${e.villagerId} at ${pos.x},${pos.y} facing ${e.facing}, target ${at === null ? 'none' : `${at.x},${at.y}`}`;
  const bad = (why: string): string => `${why}: ${where}`;
  switch (e.actionId) {
    case 'chop_tree':
    case 'clear_stump':
    case 'gather_stone':
      if (feature === undefined) return bad('no target feature');
      return orthogonal(pos, feature) && faces(feature) ? null : bad('not squarely beside it, facing it');
    case 'forage':
    case 'construct':
    case 'harvest':
    case 'draw_water':
    case 'admire':
      if (feature === undefined) return bad('no target feature');
      return touching(pos, feature) && faces(feature) ? null : bad('not beside it, facing it');
    case 'plant_sapling':
    case 'sow':
      if (tile === null) return bad('no target tile');
      return touching(pos, tile) && faces(tile) ? null : bad('not beside the tile, facing it');
    case 'fish':
      if (tile === null || world.map.waterAt(tile.x, tile.y) === 0) return bad('no water targeted');
      return orthogonal(pos, tile) && bank(world, pos.x, pos.y) && faces(tile) ? null : bad('not on a bank beside the water, facing it');
    case 'build_dam':
    case 'remove_dam':
      if (tile === null) return bad('no target tile');
      return orthogonal(pos, tile) && bank(world, pos.x, pos.y, true) && faces(tile) ? null : bad('not on the bank beside the dam tile, facing it');
    case 'chat': {
      // Villagers may share a tile; one of those at the target is the partner, and turns to face the chatter.
      const there = world.villagers().filter((o) => o.id !== v.id && at !== null && o.x === at.x && o.y === at.y);
      if (there.length === 0 || tile === null) return bad('no partner at the target');
      const back = toward({ x: at?.x ?? 0, y: at?.y ?? 0 }, { x: pos.x, y: pos.y, w: 1, h: 1 });
      return orthogonal(pos, tile) && faces(tile) && there.some((o) => o.facing === back) ? null : bad('the two are not squarely beside each other, facing each other');
    }
    case 'rest':
    case 'eat':
    case 'celebrate':
    case 'sleep':
      return openGround(world, pos.x, pos.y) ? null : bad('not on open ground');
    case 'campfire':
      if (tile === null || world.map.featureAt(tile.x, tile.y)?.kind !== 'campfire') return bad('no campfire');
      if (world.weather.kind === 'rain' || world.weather.kind === 'storm') return bad('fire lit in wet weather');
      return orthogonal(pos, tile) && faces(tile) ? null : bad('not squarely beside the fire, facing it');
    case 'shelter': {
      if (feature === undefined) return bad('no shelter');
      const door = { x: feature.x + Math.floor(feature.w / 2), y: feature.y + feature.h };
      const doorOpen = world.map.inBounds(door.x, door.y) && openGround(world, door.x, door.y);
      if (!orthogonal(pos, feature) || !faces(feature)) return bad('not beside the shelter, facing it');
      return !doorOpen || (pos.x === door.x && pos.y === door.y) ? null : bad('not at the door');
    }
    case 'read':
      if (feature === undefined || !tagsAt(world, feature.x, feature.y).includes('shade')) return bad('no mature tree');
      if (world.clock.phase !== 'day' || world.weather.kind === 'rain' || world.weather.kind === 'storm') return bad('not fair daytime');
      return orthogonal(pos, feature) && openGround(world, pos.x, pos.y) && faces(feature, true) ? null : bad('not beside the tree on open ground, back to it');
    case 'sit_bench':
      if (feature === undefined || !tagsAt(world, feature.x, feature.y).includes('seat')) return bad('no bench');
      return orthogonal(pos, feature) && e.facing === 's' ? null : bad('not beside the bench, facing its front');
    case 'watch_water':
      if (tile === null || world.map.waterAt(tile.x, tile.y) === 0) return bad('no water targeted');
      return orthogonal(pos, tile) && (isBridge(world, pos.x, pos.y) || bank(world, pos.x, pos.y)) && faces(tile) ? null : bad('not on a bridge or bank beside the water, facing it');
    case 'browse_market':
      if (feature === undefined || !tagsAt(world, feature.x, feature.y).includes('market')) return bad('no market stall');
      return pos.y === feature.y + feature.h && pos.x >= feature.x && pos.x < feature.x + feature.w && faces(feature) ? null : bad('not in front of the stall, facing it');
    case 'tend_animals': {
      // Animals may share a tile; one of them has to be the idle or grazing one being tended.
      const here = world.animals().filter((a) => at !== null && a.x === at.x && a.y === at.y);
      if (here.length === 0 || tile === null) return bad('no animal at the target');
      return here.some((a) => a.state === 'idle' || a.state === 'grazing') && orthogonal(pos, tile) && faces(tile) ? null : bad('not squarely beside an idle animal, facing it');
    }
    default:
      return null;
  }
}

export function watch(world: World): { started: Started[]; bad: string[] } {
  const out = { started: [] as Started[], bad: [] as string[] };
  world.on((e) => {
    if (e.type !== 'actionStarted') return;
    out.started.push(e);
    const why = problem(world, e);
    if (why !== null) out.bad.push(why);
  });
  return out;
}

