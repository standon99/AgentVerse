import type { EffectDefinition } from './manifest.js';

export interface EffectLayout {
  /** Width of one frame in the strip, in pixels. */
  readonly frameW: number;
  readonly frameH: number;
  readonly count: number;
}

/**
 * Effects whose art is two tiles wide per frame. The manifest lists these strips as 32 px
 * frames, but each ring or splash is drawn centred on the boundary between two of those, so
 * showing the 32 px pieces one at a time draws half a ring at the edge of the tile. Used only
 * while the manifest still says 32; once it says 64 the manifest is simply followed.
 */
const DOUBLE_WIDE = new Set(['water_ripple', 'water_ripple_back', 'splash', 'splash_back']);

/** How the frames of an effect strip are cut, correcting the known mislabelled strips. */
export function effectLayout(name: string, def: EffectDefinition): EffectLayout {
  const [w, h] = def.frameSize;
  if (DOUBLE_WIDE.has(name) && def.frames % 2 === 0 && w === 32) {
    return { frameW: w * 2, frameH: h, count: def.frames / 2 };
  }
  return { frameW: w, frameH: h, count: def.frames };
}

/**
 * Where an effect's visual centre is inside its frame, from the painted pixels (`bounds` is the
 * box around them), rounded to whole pixels so it can be pinned to a tile centre without blur.
 */
export function visualCentre(bounds: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }): { x: number; y: number } {
  return { x: Math.round((bounds.x0 + bounds.x1 + 1) / 2), y: Math.round((bounds.y0 + bounds.y1 + 1) / 2) };
}
