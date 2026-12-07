import type { TargetResolver } from '../actions/target-resolver.js';
import type { SimServices } from '../actions/sim-services.js';
import { chebyshev, octile, type Point } from '../core/geometry.js';
import type { Feature } from '../world/tile-grid.js';
import type { Villager } from './villager.js';

export const CART_LIMIT = 12;

export function gatherMaterial(actionId: string): string | undefined {
  return actionId === 'chop_tree' ? 'wood' : actionId === 'gather_stone' ? 'stone' : undefined;
}

export function cartAmount(cart: Readonly<Feature>): number {
  return Object.values(cart.cartLoad ?? {}).reduce((total, amount) => total + amount, 0);
}

export function pickupPlan(sim: SimServices, resolver: TargetResolver, villager: Villager): { cart: Feature; path: Point[] } | undefined {
  const stores = sim.stock.storehouses();
  if (stores.length === 0) return undefined;
  const candidates = sim.grid.allFeatures().filter((f) => f.kind === 'cart' && chebyshev(villager.position, f) <= 10
    && ![...sim.villagers.values()].some((v) => v !== villager && v.task?.cartPickup === f.id));
  candidates.sort((a, b) => octile(villager.position, a) - octile(villager.position, b));
  const storeGoals = stores.flatMap((store) => resolver.featureGoals(store, 'adjacent'));
  for (const cart of candidates) {
    const path = sim.pathfinder.findPath(villager.position, resolver.featureGoals(cart, 'adjacent'));
    if (path !== null && sim.pathfinder.findPath(path.at(-1) ?? villager.position, storeGoals) !== null) return { cart, path };
  }
  return undefined;
}

export function parkCart(sim: SimServices, villager: Villager, store?: Feature): void {
  const cart = villager.cart;
  if (cart === undefined) return;
  const { grid } = sim;
  // The moving cart reserves its own tile. Release it while checking parking places.
  villager.cart = undefined;
  const origin = store ?? villager.position;
  let best: Point | undefined;
  let distance = Number.POSITIVE_INFINITY;
  for (let y = 0; y < grid.height; y++) for (let x = 0; x < grid.width - 1; x++) {
    const at = { x, y };
    const dx = Math.max(origin.x - x - 1, x - origin.x - (store?.w ?? 1) + 1, 0);
    const dy = Math.max(origin.y - y, y - origin.y - (store?.h ?? 1) + 1, 0);
    const score = Math.max(dx, dy) * (grid.width + grid.height) + octile(at, villager.position);
    if (score >= distance || !grid.fits(x, y, 2, 1) || grid.waterAt(x, y) > 0 || grid.waterAt(x + 1, y) > 0) continue;
    if ([...sim.villagers.values()].some((v) => !v.held && v.y === y && v.x >= x && v.x <= x + 1)) continue;
    best = at;
    distance = score;
  }
  if (best === undefined) {
    villager.cart = cart;
    return;
  }
  const remaining: Record<string, number> = {};
  for (const [item, amount] of Object.entries(cart.cartLoad ?? {})) {
    const moved = villager.adjust(item, amount, sim.kinds.items.get(item)?.carryLimit ?? Infinity);
    if (moved < amount) remaining[item] = amount - moved;
  }
  cart.cartLoad = remaining;
  sim.editor.parkCart(cart, best);
}
