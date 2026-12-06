import type { VillagerView } from '@agent-village/protocol';
import type { LookComposer } from '../art/look-composer.js';

/** The part of a 64-pixel frame the body fills, from just above the tallest hat to the feet. */
const CROP = { x: 12, y: 6, width: 40, height: 58 } as const;
/** Art pixels are drawn this many canvas pixels wide in UI portraits. */
const PORTRAIT_SCALE = 2;

/**
 * Paints a villager's portrait: its composed look, sitting if dormant, facing the viewer. Returns
 * the canvas at once (the UI lays out around it) and fills it in when the look is ready, which is
 * immediate once the village has composed it. Scaled here with smoothing off rather than by CSS,
 * so it stays crisp even where `image-rendering: pixelated` is not honoured.
 */
export function portraitPainter(looks: LookComposer): (view: VillagerView) => HTMLCanvasElement {
  return (view) => {
    const canvas = document.createElement('canvas');
    canvas.width = CROP.width * PORTRAIT_SCALE;
    canvas.height = CROP.height * PORTRAIT_SCALE;
    const asleep = view.activity === 'dormant';
    looks
      .sheet(view.profile.look?.preset ?? 'villager')
      .then((sheet) => {
        const frame = sheet.frame(asleep ? 'sit' : 'idle', null, 's', 0);
        const context = canvas.getContext('2d');
        if (!frame || !context) return;
        context.imageSmoothingEnabled = false;
        const offset = (frame.size - 64) / 2;
        context.drawImage(
          frame.canvas,
          frame.x + offset + CROP.x,
          frame.y + offset + CROP.y,
          CROP.width,
          CROP.height,
          0,
          0,
          canvas.width,
          canvas.height,
        );
      })
      .catch((error: unknown) => console.error('Could not draw a portrait', error));
    return canvas;
  };
}
