import type { FeatureKindInfo, VillagerId, WorldFeature, WorldIntentRequest } from '@agentverse/protocol';

/** One line of a right-click menu that asks the world for something. */
export interface WorldMenuEntry {
  readonly label: string;
  readonly request: WorldIntentRequest;
}

/**
 * Things worth telling a villager to do, from the simulation's catalogue. Only actions that make
 * sense without picking a target: the villager finds the nearest tree, rock or water itself.
 * Chatting, eating and sleeping are left to village life.
 */
const VILLAGER_ACTIONS: readonly (readonly [label: string, actionId: string])[] = [
  ['Chop wood', 'chop_tree'],
  ['Gather stone', 'gather_stone'],
  ['Go fishing', 'fish'],
  ['Pick berries', 'forage'],
  ['Plant a sapling', 'plant_sapling'],
  ['Rest a while', 'rest'],
  ['Celebrate', 'celebrate'],
  ['Wander about', 'wander'],
];

export function villagerWorldActions(villagerId: VillagerId): WorldMenuEntry[] {
  return VILLAGER_ACTIONS.map(([label, actionId]) => ({ label, request: { villagerId, actionId } }));
}

/**
 * Pastimes offered on a villager only where the simulation says a place for them exists (a tree to
 * read under, a bench, water to watch). Asked of the simulation, never worked out here.
 */
export const LEISURE_ACTIONS: readonly (readonly [label: string, actionId: string])[] = [
  ['Read under a tree', 'read'],
  ['Sit on a bench', 'sit_bench'],
  ['Watch the water', 'watch_water'],
  ['Light a campfire', 'campfire'],
];

/** The most entries any right-click menu holds. */
export const MENU_LIMIT = 8;

/**
 * What a villager's menu offers to do in the world: the pastimes the simulation said are possible
 * (`available` action ids) first, then the usual jobs, as many as fit under the menu limit once
 * `fixedEntries` (chat, settings and whatever stop buttons show) are counted.
 */
export function villagerMenuEntries(villagerId: VillagerId, available: readonly string[], fixedEntries: number): WorldMenuEntry[] {
  const room = Math.max(0, MENU_LIMIT - fixedEntries);
  const leisure = LEISURE_ACTIONS.filter(([, actionId]) => available.includes(actionId)).map(([label, actionId]) => ({ label, request: { villagerId, actionId } }));
  return [...leisure, ...villagerWorldActions(villagerId)].slice(0, room);
}

/** The menu of an animal: a villager comes to tend it. */
export function animalWorldActions(tile: { readonly x: number; readonly y: number }): WorldMenuEntry[] {
  return [{ label: 'Tend', request: { actionId: 'tend_animals', target: { type: 'tile', x: tile.x, y: tile.y } } }];
}

/** What is under the pointer when the user right-clicks the ground. */
export interface GroundTarget {
  readonly x: number;
  readonly y: number;
  readonly water: number;
  readonly feature: WorldFeature | undefined;
  readonly kind: FeatureKindInfo | undefined;
}

/** Feature tags and the action each offers on that feature. */
const FEATURE_ACTIONS: readonly (readonly [tag: string, label: (kind: FeatureKindInfo) => string, actionId: string])[] = [
  ['choppable', (kind) => `Chop this ${kind.label}`, 'chop_tree'],
  ['quarry', () => 'Mine here', 'gather_stone'],
  ['quarryable', () => 'Gather stone here', 'gather_stone'],
  ['shade', () => 'Read here', 'read'],
  ['seat', () => 'Sit here', 'sit_bench'],
  ['fire', () => 'Sit by the fire', 'campfire'],
  ['water_point', () => 'Draw water', 'draw_water'],
  ['forageable', () => 'Pick these berries', 'forage'],
  ['stump', () => 'Clear this stump', 'clear_stump'],
  ['dam', () => 'Remove this dam', 'remove_dam'],
];

/**
 * Actions on a tree, rock, bush, stump, dam, water or open ground, for whichever free villager is
 * nearest (the core picks). The simulation still checks every one and says why when it refuses.
 */
export function groundWorldActions(target: GroundTarget): WorldMenuEntry[] {
  const entries: WorldMenuEntry[] = [];
  const { feature, kind } = target;
  if (feature && kind) {
    for (const [tag, label, actionId] of FEATURE_ACTIONS) {
      // A quarry is mined, not "gathered from": its own entry stands in for the rock one.
      if (kind.tags.includes(tag) && !(tag === 'quarryable' && kind.tags.includes('quarry'))) {
        entries.push({ label: label(kind), request: { actionId, target: { type: 'feature', featureId: feature.id } } });
      }
    }
  }
  const tile = { type: 'tile' as const, x: target.x, y: target.y };
  if (target.water > 0 && !kind?.tags.includes('dam')) {
    entries.push({ label: 'Build a dam here', request: { actionId: 'build_dam', target: tile } });
    entries.push({ label: 'Fish here', request: { actionId: 'fish', target: tile } });
  } else if (target.water === 0 && !feature) {
    entries.push({ label: 'Plant a sapling here', request: { actionId: 'plant_sapling', target: tile } });
  }
  if (target.water === 0 && (!feature || kind?.tags.includes('dam'))) {
    entries.push({ label: 'Send someone here', request: { actionId: 'go_to', target: tile } });
  }
  return entries.slice(0, MENU_LIMIT);
}
