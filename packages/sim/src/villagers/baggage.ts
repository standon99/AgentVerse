import type { SimServices } from '../actions/sim-services.js';
import type { KindRegistries } from '../world/kinds.js';
import type { Villager } from './villager.js';

/** Mixed loads fill the bag by the share of each item's carry limit. */
function bagFill(inventory: Readonly<Record<string, number>>, kinds: KindRegistries): number {
  let fill = 0;
  for (const [item, amount] of Object.entries(inventory)) {
    if (amount > 0) fill += amount / (kinds.items.get(item)?.carryLimit ?? amount);
  }
  return fill;
}

export function bagLevel(inventory: Readonly<Record<string, number>>, kinds: KindRegistries): 0 | 1 | 2 | 3 {
  const fill = bagFill(inventory, kinds);
  return fill <= 0 ? 0 : fill <= 1 / 3 ? 1 : fill <= 2 / 3 ? 2 : 3;
}

export function bagIsFull(villager: Villager, kinds: KindRegistries): boolean {
  return bagFill(villager.inventory, kinds) >= 1;
}

export function storeLoad(sim: SimServices, villager: Villager): [string, number][] {
  const needed: Record<string, number> = {};
  for (const site of sim.construction.openSites()) {
    for (const [item, amount] of Object.entries(sim.construction.missing(site))) {
      needed[item] = Math.max(needed[item] ?? 0, amount);
    }
  }
  return Object.entries(villager.inventory)
    .map(([item, amount]): [string, number] => [item, amount - (needed[item] ?? 0)])
    .filter(([, amount]) => amount > 0);
}
