import type { VillagerView } from '@agent-village/protocol';
import { drawVillagerPortrait } from './placeholder-art.js';

/** Art pixels are drawn this many canvas pixels wide in UI portraits (12 x 16 art → 60 x 80). */
const PORTRAIT_SCALE = 5;

/** The villager as the UI shows it in a portrait slot: asleep if dormant, else standing. */
export function villagerPortrait(view: VillagerView): HTMLCanvasElement {
  return drawVillagerPortrait(view.activity === 'dormant' ? 'sleep' : 'stand', PORTRAIT_SCALE);
}
