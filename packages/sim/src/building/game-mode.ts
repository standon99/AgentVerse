/**
 * How the world is played. In `survival` everything the user places is built by villagers from
 * wood and stone they gather; in `creative` the user's placements appear at once, free, and the
 * user may shape anything by hand.
 */
export type GameMode = 'survival' | 'creative';

export const GAME_MODES: readonly GameMode[] = ['survival', 'creative'];

export function isGameMode(value: unknown): value is GameMode {
  return value === 'survival' || value === 'creative';
}

/** The village's building materials. */
export const MATERIALS = ['wood', 'stone'] as const;
export type Material = (typeof MATERIALS)[number];

/** What the village holds of each material. */
export type ResourceCounts = Readonly<Record<Material, number>>;

export function isMaterial(item: string): item is Material {
  return (MATERIALS as readonly string[]).includes(item);
}

/**
 * Everything the village holds: what its storehouses keep plus what villagers carry. What is
 * already delivered to a construction site is spent and not counted.
 */
export function countResources(stored: (item: Material) => number, inventories: Iterable<Readonly<Record<string, number>>>): ResourceCounts {
  const out: Record<Material, number> = { wood: 0, stone: 0 };
  for (const item of MATERIALS) out[item] = stored(item);
  for (const inventory of inventories) for (const item of MATERIALS) out[item] += inventory[item] ?? 0;
  return out;
}

/** Drops retired resources when reading old inventories and construction costs. */
export function materialAmounts(items: Readonly<Record<string, number>>): Record<string, number> {
  return Object.fromEntries(Object.entries(items).filter(([item]) => isMaterial(item)));
}

/** What `cost` asks for beyond what `have` holds, per material; empty when it is covered. */
export function shortfallOf(cost: Readonly<Record<string, number>>, have: ResourceCounts): Partial<Record<Material, number>> {
  const out: Partial<Record<Material, number>> = {};
  for (const item of MATERIALS) {
    const lacking = (cost[item] ?? 0) - have[item];
    if (lacking > 0) out[item] = lacking;
  }
  return out;
}
