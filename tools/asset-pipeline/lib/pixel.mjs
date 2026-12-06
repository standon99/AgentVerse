// Small pixel-art helpers on Img (lib/img.mjs). Nearest-neighbour only; no smoothing.
import { Img } from './img.mjs';

export const opaque = (img, x, y) => x >= 0 && y >= 0 && x < img.w && y < img.h && img.data[img.idx(x, y) + 3] > 127;

export function trimBox(img) {
  let x0 = img.w, y0 = img.h, x1 = -1, y1 = -1;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if (img.data[img.idx(x, y) + 3]) {
    if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
  }
  if (x1 < 0) throw new Error('trim: empty image');
  return [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}
export function trim(img) {
  const [x, y, w, h] = trimBox(img);
  return { img: img.crop(x, y, w, h), x, y };
}
export function cropTrim(img, x, y, w, h) {
  const t = trim(img.crop(x, y, w, h));
  return { img: t.img, x: x + t.x, y: y + t.y };
}

// Join pieces left to right / top to bottom.
export function hcat(...parts) {
  const out = new Img(parts.reduce((s, p) => s + p.w, 0), Math.max(...parts.map((p) => p.h)));
  let x = 0;
  for (const p of parts) { out.drawAll(p, x, 0); x += p.w; }
  return out;
}
export function vcat(...parts) {
  const out = new Img(Math.max(...parts.map((p) => p.w)), parts.reduce((s, p) => s + p.h, 0));
  let y = 0;
  for (const p of parts) { out.drawAll(p, 0, y); y += p.h; }
  return out;
}

// Paint `tex` (tiled) into dst wherever mask(x, y) is true.
export function texFill(dst, tex, mask, ox = 0, oy = 0) {
  for (let y = 0; y < dst.h; y++) for (let x = 0; x < dst.w; x++) {
    if (!mask(x, y)) continue;
    const tx = (((x + ox) % tex.w) + tex.w) % tex.w, ty = (((y + oy) % tex.h) + tex.h) % tex.h;
    const [r, g, b, a] = tex.get(tx, ty);
    if (a) dst.set(x, y, r, g, b, 255);
  }
}

// Recolour opaque pixels on the silhouette edge (an empty 4-neighbour) to `rgb`.
// outsideFilled(x, y) says whether a pixel outside the image counts as filled.
export function outlineInside(img, rgb, outsideFilled = () => false) {
  const filled = (x, y) => (x < 0 || y < 0 || x >= img.w || y >= img.h ? outsideFilled(x, y) : img.data[img.idx(x, y) + 3] > 127);
  const edge = [];
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++)
    if (filled(x, y) && img.data[img.idx(x, y) + 3] > 127 && (!filled(x - 1, y) || !filled(x + 1, y) || !filled(x, y - 1) || !filled(x, y + 1))) edge.push([x, y]);
  for (const [x, y] of edge) img.set(x, y, ...rgb, 255);
  return img;
}

// Grow the silhouette by one pixel of `rgb` (4-neighbourhood).
export function outlineOutside(img, rgb) {
  const add = [];
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) {
    if (opaque(img, x, y)) continue;
    if (opaque(img, x - 1, y) || opaque(img, x + 1, y) || opaque(img, x, y - 1) || opaque(img, x, y + 1)) add.push([x, y]);
  }
  for (const [x, y] of add) img.set(x, y, ...rgb, 255);
  return img;
}

// Downscale by an integer factor, each block becoming its most frequent opaque
// colour (transparent if fewer than half the block is opaque). Keeps the
// source's own colours, which keeps the result on the source palette.
export function downsampleMode(img, f) {
  const out = new Img(Math.ceil(img.w / f), Math.ceil(img.h / f));
  for (let by = 0; by < out.h; by++) for (let bx = 0; bx < out.w; bx++) {
    const counts = new Map();
    let n = 0;
    for (let y = by * f; y < Math.min(img.h, by * f + f); y++) for (let x = bx * f; x < Math.min(img.w, bx * f + f); x++) {
      const [r, g, b, a] = img.get(x, y);
      if (a < 128) continue;
      n++;
      const k = (r << 16) | (g << 8) | b;
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    if (n * 2 < f * f) continue;
    let best = 0, bk = 0;
    for (const [k, c] of counts) if (c > best) { best = c; bk = k; }
    out.set(bx, by, bk >> 16, (bk >> 8) & 255, bk & 255, 255);
  }
  return out;
}

export const lum = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;
export const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export const rgbHex = ([r, g, b]) => '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');

// Recolour by luminance rank: each source colour maps to the ramp colour at the same relative brightness.
export function recolourByLuminance(img, ramp) {
  const cols = new Map();
  for (let i = 0; i < img.data.length; i += 4) if (img.data[i + 3]) cols.set((img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2], 1);
  const list = [...cols.keys()].map((k) => [k >> 16, (k >> 8) & 255, k & 255]).sort((a, b) => lum(a) - lum(b));
  const lo = lum(list[0]), hi = lum(list[list.length - 1]);
  const map = new Map(list.map((c) => [c.join(','), ramp[Math.min(ramp.length - 1, Math.round(((lum(c) - lo) / Math.max(1, hi - lo)) * (ramp.length - 1)))]]));
  return img.clone().mapColors((c) => map.get(c.join(',')));
}

// Most frequent colours of the opaque pixels in some regions, near-duplicates merged.
export function colourCounts(regions) {
  const m = new Map();
  for (const { img, x = 0, y = 0, w = img.w, h = img.h } of regions)
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
      const [r, g, b, a] = img.get(xx, yy);
      if (a < 255) continue;
      const k = `${r},${g},${b}`;
      m.set(k, (m.get(k) || 0) + 1);
    }
  return [...m].map(([k, n]) => ({ rgb: k.split(',').map(Number), n })).sort((a, b) => b.n - a.n);
}
