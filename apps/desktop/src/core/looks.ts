import type { VillagerLook } from '@agent-village/protocol';

/**
 * Preset looks from the asset manifest (`themes.medieval.presets`), in the order new villagers
 * get them: mixed so the first few townsfolk already differ in body, colour and costume. The
 * core only needs the ids; the view composes the art. A test checks this list against the manifest.
 */
export const LOOK_PRESETS = [
  'farmer',
  'blacksmith',
  'wizard',
  'explorer',
  'pirate',
  'admiral',
  'knight',
  'festive_elf',
  'professor',
  'ninja',
  'viking',
  'royalty',
  'chef',
  'office_worker',
  'night_hero',
  'villager',
] as const;

/** Worn by a villager whose look is unknown to this build. */
export const FALLBACK_LOOK: VillagerLook = { preset: 'villager' };

/** The first preset nobody wears yet; once all are taken, the least worn, so looks stay spread out. */
export function pickLook(worn: readonly (VillagerLook | undefined)[]): VillagerLook {
  const counts = new Map<string, number>();
  for (const look of worn) {
    if (look) counts.set(look.preset, (counts.get(look.preset) ?? 0) + 1);
  }
  let best: string = LOOK_PRESETS[0];
  let bestCount = Number.POSITIVE_INFINITY;
  for (const preset of LOOK_PRESETS) {
    const count = counts.get(preset) ?? 0;
    if (count < bestCount) {
      best = preset;
      bestCount = count;
    }
  }
  return { preset: best };
}
