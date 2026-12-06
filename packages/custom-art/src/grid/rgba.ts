import { hexToRgb, MASTER_PALETTE, TRANSPARENT, type Palette } from '../kit/palette.js';
import { PixelGrid } from './pixel-grid.js';

/**
 * Plain RGBA pixels, four bytes per pixel, rows top to bottom. The same shape as the DOM's
 * `ImageData` and as decoded PNGs, so the UI can pass either without converting.
 */
export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

/** Alpha at or above this counts as opaque when reading pixels back. */
export const ALPHA_THRESHOLD = 128;

/** Draws a grid: palette colours fully opaque, index 0 fully transparent. Unknown indices are drawn transparent. */
export function gridToRgba(grid: PixelGrid, palette: Palette = MASTER_PALETTE): RgbaImage {
  const rgb = palette.colours.map((c) => (typeof c === 'string' ? hexToRgb(c) : undefined));
  const data = new Uint8Array(grid.width * grid.height * 4);
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const v = grid.at(x, y);
      if (v === palette.transparentIndex) continue;
      const c = rgb[v];
      if (c === undefined) continue;
      const k = (y * grid.width + x) * 4;
      data[k] = c.r;
      data[k + 1] = c.g;
      data[k + 2] = c.b;
      data[k + 3] = 255;
    }
  }
  return { width: grid.width, height: grid.height, data };
}

/**
 * Reads pixels that are already on the palette (a grid drawn by `gridToRgba`, or a PNG saved from
 * the editor) back to a grid. Exact: a colour that is not a palette colour is a problem, reported
 * with where it is. For arbitrary pictures use `importImage`, which maps to the nearest colour.
 */
export function rgbaToGrid(image: RgbaImage, palette: Palette = MASTER_PALETTE): { ok: true; grid: PixelGrid } | { ok: false; problems: string[] } {
  if (image.data.length !== image.width * image.height * 4) return { ok: false, problems: [`the image says ${image.width}x${image.height} but has ${image.data.length} bytes`] };
  const exact = new Map<number, number>();
  palette.colours.forEach((hex, i) => {
    const c = typeof hex === 'string' ? hexToRgb(hex) : undefined;
    if (c !== undefined && i !== palette.transparentIndex && !exact.has((c.r << 16) | (c.g << 8) | c.b)) exact.set((c.r << 16) | (c.g << 8) | c.b, i);
  });
  const out = new Uint8Array(image.width * image.height);
  const problems: string[] = [];
  let off = 0;
  for (let i = 0; i < out.length; i++) {
    const k = i * 4;
    if ((image.data[k + 3] ?? 0) < ALPHA_THRESHOLD) {
      out[i] = TRANSPARENT;
      continue;
    }
    const v = exact.get(((image.data[k] ?? 0) << 16) | ((image.data[k + 1] ?? 0) << 8) | (image.data[k + 2] ?? 0));
    if (v === undefined) {
      off++;
      if (off <= 5) problems.push(`pixel ${i % image.width},${Math.floor(i / image.width)} is not a palette colour`);
    } else out[i] = v;
  }
  if (off > 5) problems.push(`and ${off - 5} more pixels are not palette colours`);
  if (problems.length > 0) return { ok: false, problems };
  try {
    return { ok: true, grid: PixelGrid.fromIndices(image.width, image.height, out) };
  } catch (error) {
    return { ok: false, problems: [error instanceof Error ? error.message : String(error)] };
  }
}
