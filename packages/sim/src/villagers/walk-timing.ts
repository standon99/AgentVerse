import type { Point } from '../core/geometry.js';
import type { SimServices } from '../actions/sim-services.js';
import type { Villager } from './villager.js';

/** Simulated ms to walk one tile of cost 1 in a straight line. */
export const STEP_MS = 450;

export function walkStepMs(sim: SimServices, villager: Villager, from: Point, to: Point): number {
  const cost = sim.walk.costAt(to.x, to.y);
  const diagonal = to.x !== from.x && to.y !== from.y;
  return Math.round(STEP_MS * (Number.isFinite(cost) ? cost : 1) * (diagonal ? Math.SQRT2 : 1) *
    sim.weather.effects.walkFactor / (villager.cart === undefined ? 1 : 0.8));
}
