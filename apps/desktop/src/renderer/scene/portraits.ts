import type { VillagerView } from '@agent-village/protocol';
import type { LookComposer } from '../art/look-composer.js';

/** A part of a 64-pixel frame. */
export interface PortraitCrop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PortraitOptions {
  readonly crop: PortraitCrop;
  /** Art pixels are drawn this many canvas pixels wide. */
  readonly scale: number;
  /** Sits when dormant. Off for a small head crop, which sitting would push out of frame. */
  readonly sitWhenAsleep: boolean;
}

/** The whole body, from just above the tallest hat to the feet, at twice size: the wake pop-up. */
export const BODY_PORTRAIT: PortraitOptions = { crop: { x: 12, y: 6, width: 40, height: 58 }, scale: 2, sitWhenAsleep: true };
/** Head and shoulders at art size: a row of the town register. */
export const HEAD_PORTRAIT: PortraitOptions = { crop: { x: 16, y: 8, width: 32, height: 32 }, scale: 1, sitWhenAsleep: false };

/**
 * Paints a villager's portrait: its composed look, sitting if dormant, facing the viewer. Returns
 * the canvas at once (the UI lays out around it) and fills it in when the look is ready, which is
 * immediate once the village has composed it. Scaled here with smoothing off rather than by CSS,
 * so it stays crisp even where `image-rendering: pixelated` is not honoured.
 */
export function portraitPainter(looks: LookComposer, options: PortraitOptions = BODY_PORTRAIT): (view: VillagerView) => HTMLCanvasElement {
  const { crop, scale } = options;
  return (view) => {
    const canvas = document.createElement('canvas');
    canvas.width = crop.width * scale;
    canvas.height = crop.height * scale;
    const asleep = options.sitWhenAsleep && view.activity === 'dormant';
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
          frame.x + offset + crop.x,
          frame.y + offset + crop.y,
          crop.width,
          crop.height,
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
