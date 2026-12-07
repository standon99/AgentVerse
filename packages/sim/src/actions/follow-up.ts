import { octile, type Point } from '../core/geometry.js';
import type { Task, Villager } from '../villagers/villager.js';
import type { ActionCatalog } from './action-catalog.js';
import type { ActionDefinition, Intent, IntentResult } from './action-types.js';
import type { IntentValidator } from './intent-validator.js';
import type { SimServices } from './sim-services.js';

/** How far from where the first action happened the follow-up looks, when its own action names no reach. */
const DEFAULT_REACH = 6;

export interface FollowUpDeps {
  readonly sim: SimServices;
  readonly catalog: ActionCatalog;
  readonly validator: IntentValidator;
  /** The world's single entry point for intents. */
  readonly submit: (intent: Intent) => IntentResult;
}

/**
 * Starts the same villager's next action on the nearest reachable tile that passes its rules.
 * Automatic planting respects protected ground, even when the user ordered the chop.
 */
export function startFollowUp(deps: FollowUpDeps, villager: Villager, finished: ActionDefinition, task: Task): boolean {
  if (finished.followedBy === undefined || villager.task !== null) return false;
  const next = deps.catalog.get(finished.followedBy);
  if (next === undefined) return false;
  const origin: Point = task.target.focus ?? villager.position;
  for (const at of nearestFittingTiles(deps, next, origin)) {
    if (deps.sim.protection.isProtected(at.x, at.y, 'world')) continue;
    const source = villager.busy === null ? 'autonomy' : task.source;
    const intent: Intent = { villagerId: villager.id, actionId: next.id, target: { type: 'tile', x: at.x, y: at.y }, source };
    // Asked of the validator first, so a tile that is refused leaves no rejection in the log.
    if (!deps.validator.validate(intent).ok) continue;
    return deps.submit(intent).accepted;
  }
  return false;
}

/** Tiles within reach of `origin` that the action's tile rule accepts, nearest first, then top to bottom and left to right. */
function nearestFittingTiles(deps: FollowUpDeps, action: ActionDefinition, origin: Point): Point[] {
  const { grid } = deps.sim;
  const rule = action.target.tileRule === undefined ? undefined : deps.catalog.rules.tiles.get(action.target.tileRule);
  const reach = action.target.searchRadius ?? DEFAULT_REACH;
  const found: { at: Point; distance: number }[] = [];
  for (let y = Math.max(0, origin.y - reach); y <= Math.min(grid.height - 1, origin.y + reach); y++) {
    for (let x = Math.max(0, origin.x - reach); x <= Math.min(grid.width - 1, origin.x + reach); x++) {
      if (rule !== undefined && rule.check(deps.sim, x, y, 'world') !== null) continue;
      found.push({ at: { x, y }, distance: octile(origin, { x, y }) });
    }
  }
  found.sort((a, b) => a.distance - b.distance || a.at.y - b.at.y || a.at.x - b.at.x);
  return found.map((f) => f.at);
}
