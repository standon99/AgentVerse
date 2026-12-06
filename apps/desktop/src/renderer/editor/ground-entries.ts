import type { GroundInfo, PlaceableInfo } from '@agent-village/protocol';

/** Grounds that are never painted, whatever the simulation says: roads and fields come from building, water is not ground. */
const NEVER_PAINTED = new Set(['road', 'tilled_soil', 'water']);

/** Palette entries for painting ground are told apart from things to place by this id prefix. */
export const GROUND_ENTRY_PREFIX = 'ground:';

/** Whether a palette entry paints ground instead of placing something. */
export function isGroundEntry(entry: PlaceableInfo | undefined): entry is PlaceableInfo & { readonly ground: string } {
  return entry?.category === 'ground' && entry.ground !== null;
}

/**
 * The palette's Ground group: one entry for each ground that may be painted, in the simulation's
 * order. A ground a theme marks unpaintable, a farm's soil, a road and water are left out.
 */
export function groundEntries(grounds: readonly GroundInfo[]): PlaceableInfo[] {
  return grounds
    .filter((ground) => !ground.unpaintable && !ground.farmland && !NEVER_PAINTED.has(ground.id))
    .map((ground) => ({
      id: `${GROUND_ENTRY_PREFIX}${ground.id}`,
      title: ground.label.charAt(0).toUpperCase() + ground.label.slice(1),
      description: `Paint the ground ${ground.label}. Click a tile, or press and drag over several.`,
      category: 'ground',
      custom: false,
      feature: null,
      ground: ground.id,
      animal: null,
      footprint: { w: 1, h: 1 },
      modes: ['single'],
      cost: {},
      workSeconds: 0,
      instantOnly: true,
      blocksMovement: false,
      natural: false,
    }));
}
