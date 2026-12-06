import { colourOf, MASTER_PALETTE, type Palette, type Rgb } from './palette.js';

/** A colour in Oklab: perceptual lightness `l` (0 to 1) and opponent axes `a`, `b`. */
export interface Lab {
  readonly l: number;
  readonly a: number;
  readonly b: number;
}

function linear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/**
 * sRGB to Oklab (Björn Ottosson, 2020). Chosen over RGB or redmean distance because equal
 * distances look equally different: a dark green photo pixel lands on the palette's dark green,
 * not on a grey that happens to be numerically close.
 */
export function rgbToOklab(c: Rgb): Lab {
  const r = linear(c.r);
  const g = linear(c.g);
  const b = linear(c.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    l: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

export function labDistance(x: Lab, y: Lab): number {
  return Math.hypot(x.l - y.l, x.a - y.a, x.b - y.b);
}

/**
 * Maps any colour to the nearest palette colour in Oklab. Remembers answers, because a picture
 * repeats colours and the palette is small.
 */
export class PaletteMatcher {
  private readonly entries: readonly { readonly index: number; readonly lab: Lab }[];
  private readonly cache = new Map<number, { index: number; distance: number }>();

  constructor(palette: Palette = MASTER_PALETTE) {
    const entries: { index: number; lab: Lab }[] = [];
    palette.colours.forEach((_, index) => {
      const rgb = colourOf(index, palette);
      if (rgb !== undefined && index !== palette.transparentIndex) entries.push({ index, lab: rgbToOklab(rgb) });
    });
    this.entries = entries;
  }

  /** The nearest index and its Oklab distance (0 = exact; about 0.02 is barely visible, 0.1 is obvious). */
  nearest(c: Rgb): { readonly index: number; readonly distance: number } {
    const key = (c.r << 16) | (c.g << 8) | c.b;
    const hit = this.cache.get(key);
    if (hit !== undefined) return hit;
    const lab = rgbToOklab(c);
    let best = { index: this.entries[0]?.index ?? 1, distance: Infinity };
    for (const e of this.entries) {
      const d = labDistance(lab, e.lab);
      if (d < best.distance) best = { index: e.index, distance: d };
    }
    this.cache.set(key, best);
    return best;
  }
}
