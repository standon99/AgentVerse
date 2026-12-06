import { canvasFor, footprintLabel, isFootprint, type CanvasSize, type Footprint } from '../kit/conventions.js';
import { PaletteMatcher } from '../kit/colour-match.js';
import { MASTER_PALETTE, TRANSPARENT, type Palette } from '../kit/palette.js';
import { PixelGrid } from '../grid/pixel-grid.js';
import { ALPHA_THRESHOLD, type RgbaImage } from '../grid/rgba.js';
import { autoOutline } from '../grid/toolkit.js';

/** Largest picture accepted, so a huge photo cannot stall the app's core. */
export const MAX_IMPORT_SIDE = 4096;

export interface ImportOptions {
  readonly footprint: Footprint;
  readonly size: CanvasSize;
  /** Alpha at or above this is opaque; below it, transparent. Default 128. */
  readonly alphaThreshold?: number;
  /** Add the kit's outline around the result (default false: imported art often has its own). */
  readonly outline?: boolean;
  readonly palette?: Palette;
}

export interface ImportReport {
  readonly source: { readonly width: number; readonly height: number };
  /** The part of the source that holds anything opaque (transparent margins are trimmed). */
  readonly trimmed: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** `exact`: copied pixel for pixel; `upscale`: each pixel became a whole block; `downscale`: blocks became one pixel by vote. */
  readonly method: 'exact' | 'upscale' | 'downscale';
  /** Output pixels per source pixel along each axis (below 1 when shrunk). */
  readonly scale: number;
  /** Where the picture landed on the canvas. */
  readonly placed: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly opaqueSourcePixels: number;
  /** Opaque source pixels whose colour is not exactly a palette colour. */
  readonly offPalettePixels: number;
  /** Source pixels neither fully opaque nor fully transparent. */
  readonly partialAlphaPixels: number;
  /** Mean and largest Oklab distance from a source colour to the palette colour it became (0.02 barely visible, above 0.1 obvious). */
  readonly meanColourError: number;
  readonly maxColourError: number;
  /** Share (0 to 1) of opaque source pixels that changed colour or transparency. The UI warns above a few percent. */
  readonly changedShare: number;
  readonly coloursUsed: number;
  /** Sentences for the import dialog; empty when the picture came in unchanged. */
  readonly warnings: readonly string[];
}

export type ImportResult = { readonly ok: true; readonly grid: PixelGrid; readonly report: ImportReport } | { readonly ok: false; readonly message: string };

/**
 * Turns any picture into a piece's art for a footprint: trims transparent margins, scales to fit
 * the canvas keeping the aspect ratio (whole-number blocks when growing; a majority vote per
 * block when shrinking, so edges stay hard and no blended colours appear), turns alpha into
 * on-or-off, and maps every colour to the nearest palette colour in Oklab. Places the result on
 * the ground line, centred, with a one-pixel margin for the outline.
 */
export function importImage(image: RgbaImage, options: ImportOptions): ImportResult {
  if (!isFootprint(options.footprint)) return { ok: false, message: 'Choose a footprint from 1 by 1 to 4 by 4.' };
  if (!Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width < 1 || image.height < 1) return { ok: false, message: 'The picture has no pixels.' };
  if (image.width > MAX_IMPORT_SIDE || image.height > MAX_IMPORT_SIDE) return { ok: false, message: `The picture is ${image.width}x${image.height}; pictures up to ${MAX_IMPORT_SIDE} pixels on a side can be imported.` };
  if (image.data.length !== image.width * image.height * 4) return { ok: false, message: 'The picture data does not match its size.' };

  const palette = options.palette ?? MASTER_PALETTE;
  const threshold = options.alphaThreshold ?? ALPHA_THRESHOLD;
  const matcher = new PaletteMatcher(palette);
  const canvas = canvasFor(options.footprint, options.size);

  // 1. Every source pixel to a palette index (or transparent), measuring what changed.
  const n = image.width * image.height;
  const quantised = new Uint8Array(n);
  let opaque = 0;
  let off = 0;
  let partial = 0;
  let errorSum = 0;
  let errorMax = 0;
  let changed = 0;
  for (let i = 0; i < n; i++) {
    const a = image.data[i * 4 + 3] ?? 0;
    const isPartial = a > 0 && a < 255;
    if (isPartial) partial++;
    if (a < threshold) {
      quantised[i] = TRANSPARENT;
      if (isPartial) changed++;
      continue;
    }
    opaque++;
    const m = matcher.nearest({ r: image.data[i * 4] ?? 0, g: image.data[i * 4 + 1] ?? 0, b: image.data[i * 4 + 2] ?? 0 });
    quantised[i] = m.index;
    errorSum += m.distance;
    if (m.distance > errorMax) errorMax = m.distance;
    const isOff = m.distance > 1e-6;
    if (isOff) off++;
    if (isOff || isPartial) changed++;
  }
  if (opaque === 0) return { ok: false, message: 'The picture is fully transparent (or every pixel is below the transparency threshold).' };

  // 2. Trim, unless the picture is already exactly this canvas (art saved from the editor).
  const exact = image.width === canvas.width && image.height === canvas.height;
  const box = exact ? { x: 0, y: 0, width: image.width, height: image.height } : opaqueBox(quantised, image.width, image.height);

  // 3. Scale into the canvas, leaving a pixel for the outline on the left, right and top, and the last row free as in the kit's examples.
  let out: { width: number; height: number; px: Uint8Array };
  let method: ImportReport['method'];
  let scale: number;
  if (exact) {
    out = { width: box.width, height: box.height, px: quantised };
    method = 'exact';
    scale = 1;
  } else {
    const fitW = canvas.width - 2;
    const fitH = canvas.height - 2;
    const s = Math.min(fitW / box.width, fitH / box.height);
    if (s >= 1) {
      const k = Math.floor(s);
      out = blockUp(quantised, image.width, box, k);
      method = k === 1 ? 'exact' : 'upscale';
      scale = k;
    } else {
      const width = Math.max(1, Math.min(fitW, Math.round(box.width * s)));
      const height = Math.max(1, Math.min(fitH, Math.round(box.height * s)));
      out = voteDown(quantised, image.width, box, width, height);
      method = 'downscale';
      scale = width / box.width;
    }
  }

  const px = new Uint8Array(canvas.width * canvas.height);
  const ox = exact ? 0 : Math.floor((canvas.width - out.width) / 2);
  const oy = exact ? 0 : canvas.height - 1 - out.height;
  for (let y = 0; y < out.height; y++) for (let x = 0; x < out.width; x++) px[(y + oy) * canvas.width + x + ox] = out.px[y * out.width + x] ?? 0;
  let grid = PixelGrid.fromIndices(canvas.width, canvas.height, px);
  if (options.outline === true) grid = autoOutline(grid);

  const warnings: string[] = [];
  const changedShare = changed / Math.max(1, opaque + partial);
  if (method === 'downscale') warnings.push(`The picture was shrunk from ${box.width}x${box.height} to ${out.width}x${out.height} pixels to fit a ${footprintLabel(options.footprint)} piece; small details are lost.`);
  if (method === 'upscale') warnings.push(`The picture was enlarged ${scale} times (each pixel became a ${scale}x${scale} block).`);
  if (off > 0) warnings.push(`${pct(off / opaque)} of the pixels changed colour to the nearest palette colour${errorMax > 0.1 ? '; some changed visibly' : ''}.`);
  if (partial > 0) warnings.push(`${partial} partly transparent pixel${partial === 1 ? ' was' : 's were'} made fully opaque or fully transparent.`);
  const coloursUsed = new Set(grid.indices()).size - (grid.opaqueCount() < grid.width * grid.height ? 1 : 0);
  return {
    ok: true,
    grid,
    report: {
      source: { width: image.width, height: image.height },
      trimmed: box,
      method,
      scale,
      placed: { x: ox, y: oy, width: out.width, height: out.height },
      opaqueSourcePixels: opaque,
      offPalettePixels: off,
      partialAlphaPixels: partial,
      meanColourError: errorSum / opaque,
      maxColourError: errorMax,
      changedShare,
      coloursUsed,
      warnings,
    },
  };
}

function pct(share: number): string {
  const p = share * 100;
  return `${p < 1 ? p.toFixed(1) : Math.round(p)}%`;
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function opaqueBox(px: Uint8Array, width: number, height: number): Box {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (px[y * width + x] === TRANSPARENT) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** Nearest-neighbour enlargement by a whole factor: pixel art stays crisp. */
function blockUp(px: Uint8Array, stride: number, box: Box, k: number): { width: number; height: number; px: Uint8Array } {
  const width = box.width * k;
  const height = box.height * k;
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[y * width + x] = px[(box.y + Math.floor(y / k)) * stride + box.x + Math.floor(x / k)] ?? 0;
  return { width, height, px: out };
}

/**
 * Shrinks by a vote per block: a block becomes transparent when most of it is, otherwise its most
 * frequent palette colour. Averaging would invent in-between colours (and a blur); voting keeps
 * the hard edges and flat areas that make pixel art read.
 */
function voteDown(px: Uint8Array, stride: number, box: Box, width: number, height: number): { width: number; height: number; px: Uint8Array } {
  const out = new Uint8Array(width * height);
  const counts = new Map<number, number>();
  for (let y = 0; y < height; y++) {
    const sy0 = box.y + Math.floor((y * box.height) / height);
    const sy1 = Math.max(sy0 + 1, box.y + Math.floor(((y + 1) * box.height) / height));
    for (let x = 0; x < width; x++) {
      const sx0 = box.x + Math.floor((x * box.width) / width);
      const sx1 = Math.max(sx0 + 1, box.x + Math.floor(((x + 1) * box.width) / width));
      counts.clear();
      let clear = 0;
      let solid = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const v = px[sy * stride + sx] ?? 0;
          if (v === TRANSPARENT) clear++;
          else {
            solid++;
            counts.set(v, (counts.get(v) ?? 0) + 1);
          }
        }
      }
      if (clear > solid) continue;
      let best = TRANSPARENT;
      let bestCount = 0;
      for (const [v, c] of counts) {
        if (c > bestCount || (c === bestCount && v < best)) {
          best = v;
          bestCount = c;
        }
      }
      out[y * width + x] = best;
    }
  }
  return { width, height, px: out };
}
