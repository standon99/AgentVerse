// Turns a picture from an image model into pixel art that sits beside the rest of the set.
//
// Image models draw "pixel art" at a large size with soft edges, uneven pixels and thousands of
// colours. Reduced to one colour per block of screen pixels and snapped to a fixed palette, it
// becomes real pixel art in the set's own colours. Everything here is pure: images in, images out.
import { Img } from './img.mjs';

/**
 * Colours the nature art may use beyond the master palette: the lighter greens, bark browns and
 * rock greys already found in the LPC Revised trees, bushes and rocks, plus a short blossom ramp.
 */
export const NATURE_EXTRA = [
  '#a8ca58', '#9ecf23', // leaf highlights
  '#101820', '#0f1218', '#2e1f1c', // deepest shade and outline
  '#442725', '#603429', // bark
  '#382b33', '#52414b', '#5b4f55', '#6f6464', '#ad988e', // rock
  '#7a2f5c', '#b84f84', '#de84ab', '#f3bdd0', // blossom
];

export function hexToRgb(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** sRGB (0 to 255) to Oklab, where straight-line distance matches how different two colours look. */
export function rgbToOklab([r8, g8, b8]) {
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const r = lin(r8);
  const g = lin(g8);
  const b = lin(b8);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

/** A function giving the palette colour nearest to an RGB colour. `hexes` may contain nulls (skipped). */
export function paletteMatcher(hexes) {
  const entries = [...new Set(hexes.filter(Boolean).map((h) => h.toLowerCase()))].map((hex) => ({ rgb: hexToRgb(hex), lab: rgbToOklab(hexToRgb(hex)) }));
  const cache = new Map();
  return (rgb) => {
    const key = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
    let hit = cache.get(key);
    if (!hit) {
      const lab = rgbToOklab(rgb);
      let best = Infinity;
      for (const e of entries) {
        const d = (e.lab[0] - lab[0]) ** 2 + (e.lab[1] - lab[1]) ** 2 + (e.lab[2] - lab[2]) ** 2;
        if (d < best) {
          best = d;
          hit = e.rgb;
        }
      }
      cache.set(key, hit);
    }
    return hit;
  };
}

/**
 * One art pixel per `block` by `block` screen pixels. A block is solid when most of its middle is
 * opaque; its colour is the average of the opaque pixels in its middle (the edges of a block are
 * where the model's pixels bleed into each other), snapped to the palette.
 */
export function reduceToGrid(src, block, match) {
  const w = Math.floor(src.w / block);
  const h = Math.floor(src.h / block);
  const out = new Img(w, h);
  const inset = Math.floor(block / 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let seen = 0;
      let solid = 0;
      for (let dy = inset; dy < block - inset; dy++) {
        for (let dx = inset; dx < block - inset; dx++) {
          const p = src.get(x * block + dx, y * block + dy);
          seen++;
          if (p[3] > 200) {
            solid++;
            r += p[0];
            g += p[1];
            b += p[2];
          }
        }
      }
      if (solid * 2 > seen) {
        const c = match([Math.round(r / solid), Math.round(g / solid), Math.round(b / solid)]);
        out.set(x, y, c[0], c[1], c[2], 255);
      }
    }
  }
  return out;
}

const solidAt = (img, x, y) => x >= 0 && y >= 0 && x < img.w && y < img.h && img.data[img.idx(x, y) + 3] > 0;

/** Removes stray pixels and hairs: a solid pixel with fewer than two solid neighbours (of eight) goes. Repeats until stable. */
export function removeSpecks(img) {
  const out = new Img(img.w, img.h, Buffer.from(img.data));
  for (let changed = true; changed; ) {
    changed = false;
    for (let y = 0; y < out.h; y++) {
      for (let x = 0; x < out.w; x++) {
        if (!solidAt(out, x, y)) continue;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && solidAt(out, x + dx, y + dy)) n++;
        if (n < 2) {
          out.data[out.idx(x, y) + 3] = 0;
          changed = true;
        }
      }
    }
  }
  return out;
}

/** Keeps only the largest connected solid shape (eight-way), dropping detached crumbs around it. */
export function keepLargestShape(img) {
  const label = new Int32Array(img.w * img.h);
  let best = 0;
  let bestSize = 0;
  let next = 0;
  for (let start = 0; start < label.length; start++) {
    if (label[start] !== 0 || img.data[start * 4 + 3] === 0) continue;
    next++;
    let size = 0;
    const stack = [start];
    label[start] = next;
    while (stack.length > 0) {
      const i = stack.pop();
      size++;
      const x = i % img.w;
      const y = (i - x) / img.w;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= img.w || ny >= img.h) continue;
          const j = ny * img.w + nx;
          if (label[j] === 0 && img.data[j * 4 + 3] > 0) {
            label[j] = next;
            stack.push(j);
          }
        }
      }
    }
    if (size > bestSize) {
      bestSize = size;
      best = next;
    }
  }
  const out = new Img(img.w, img.h, Buffer.from(img.data));
  for (let i = 0; i < label.length; i++) if (label[i] !== best) out.data[i * 4 + 3] = 0;
  return out;
}

/** The smallest rectangle holding every solid pixel, or null for an empty image. */
export function contentBox(img) {
  let x0 = img.w;
  let y0 = img.h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (!solidAt(img, x, y)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

export function crop(img, box) {
  const out = new Img(box.w, box.h);
  for (let y = 0; y < box.h; y++) for (let x = 0; x < box.w; x++) out.set(x, y, ...img.get(box.x + x, box.y + y));
  return out;
}

/**
 * Gives the shape a closed dark edge: every solid pixel that touches empty space (four-way) and is
 * not already dark takes the outline colour. Image models leave gaps and pale fringes in outlines.
 */
export function closeOutline(img, outlineHex, darkBelow = 0.42) {
  const outline = hexToRgb(outlineHex);
  const out = new Img(img.w, img.h, Buffer.from(img.data));
  for (let y = 0; y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (!solidAt(img, x, y)) continue;
      const edge = !solidAt(img, x - 1, y) || !solidAt(img, x + 1, y) || !solidAt(img, x, y - 1) || !solidAt(img, x, y + 1);
      if (!edge) continue;
      const p = img.get(x, y);
      if (rgbToOklab(p)[0] >= darkBelow) out.set(x, y, outline[0], outline[1], outline[2], 255);
    }
  }
  return out;
}

/**
 * The column of the foot of a standing thing: the middle of its solid pixels in its bottom rows.
 * A tree's canopy is wider than its trunk and rarely centred on it, so the anchor follows the trunk.
 */
export function footColumn(img, rows = 4) {
  let sum = 0;
  let n = 0;
  for (let y = Math.max(0, img.h - rows); y < img.h; y++) {
    for (let x = 0; x < img.w; x++) {
      if (solidAt(img, x, y)) {
        sum += x;
        n++;
      }
    }
  }
  return n === 0 ? Math.floor(img.w / 2) : Math.round(sum / n);
}

/**
 * The whole conversion of one subject: grid, palette, tidy, crop.
 * `options`: `block` (screen pixels per art pixel), `palette` (hex list), `outline` (hex, or null to
 * leave edges as drawn), `single` (keep only the largest shape; false for a sheet cell with loose parts).
 */
export function convertGenerated(src, { block = 8, palette, outline = null, single = true }) {
  let img = reduceToGrid(src, block, paletteMatcher(palette));
  img = removeSpecks(img);
  if (single) img = keepLargestShape(img);
  const box = contentBox(img);
  if (!box) throw new Error('nothing solid is left after conversion');
  img = crop(img, box);
  return outline ? closeOutline(img, outline) : img;
}

/** Cuts a sheet into `columns` by `rows` equal cells, in reading order. */
export function sheetCells(src, columns, rows) {
  const cw = Math.floor(src.w / columns);
  const ch = Math.floor(src.h / rows);
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) cells.push(crop(src, { x: c * cw, y: r * ch, w: cw, h: ch }));
  return cells;
}
