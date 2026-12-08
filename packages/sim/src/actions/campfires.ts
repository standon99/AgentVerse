import { chebyshev, octile, samePoint, type Point } from '../core/geometry.js';
import type { Villager } from '../villagers/villager.js';
import type { Feature } from '../world/tile-grid.js';
import type { ActionContext, SimServices } from './sim-services.js';

export const MIN_FIRE_VISIT_MS = 3_000;

export function temporaryFireOwner(sim: SimServices, featureId: string | null): Villager | undefined {
  if (featureId === null) return undefined;
  return [...sim.villagers.values()].find(({ task }) => task?.target.temporaryFire && task.target.featureId === featureId);
}

export function nearbyCampfires(sim: SimServices, villager: Villager): Feature[] {
  return sim.grid.allFeatures().filter((feature) => feature.kind === 'campfire' &&
    chebyshev(villager.position, feature) <= 12 &&
    !(villager.task?.target.temporaryFire && villager.task.target.featureId === feature.id))
    .sort((a, b) => octile(villager.position, a) - octile(villager.position, b));
}

export function campfireTileFree(sim: SimServices, at: Point): boolean {
  if (!sim.walk.isWalkable(at.x, at.y) || sim.grid.featureAt(at.x, at.y) !== undefined ||
    sim.grid.waterAt(at.x, at.y) > 0 || sim.grid.cartOccupies(at)) return false;
  const ground = sim.grid.groundAt(at.x, at.y);
  return ground !== 'road' && sim.kinds.ground.get(ground)?.farmland !== true;
}

export function actionCosts({ action, target }: ActionContext): Readonly<Record<string, number>> {
  return action.id === 'campfire' && target.featureId !== null ? {} : action.costs;
}

export function lightTemporaryFire(ctx: ActionContext): Feature | string {
  const { sim, target, source } = ctx;
  const at = target.focus;
  if (at === null || !campfireTileFree(sim, at) ||
    [...sim.villagers.values()].some((villager) => !villager.held && samePoint(villager.position, at))) {
    return 'there is no free tile for the campfire';
  }
  const protectedReason = sim.protection.reasonIfProtected(at.x, at.y, source);
  if (protectedReason !== null) return protectedReason;
  return sim.editor.placeFeature(at.x, at.y, 'campfire', source);
}

export function removeTemporaryFire(sim: SimServices, target: ActionContext['target'], source: ActionContext['source']): void {
  if (!target.temporaryFire || target.featureId === null) return;
  const fire = sim.grid.featureById(target.featureId);
  if (fire?.kind === 'campfire') sim.editor.changeFeature(fire, null, source);
}
