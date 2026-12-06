// A fixed warm 38-colour palette, defined here (no palette asset is used),
// and a nearest-colour remap so every pixel of a frame lands on it.
// Ramps: plum outline, browns, ochre/oranges, reds, warm olives, muted teal
// water, creams, skin.
import { Img } from './img.mjs';

export const WARM_PALETTE = [
  '#24181d', '#3b2730', '#5a3b44', '#86596a', // plum darks / outline
  '#4a2f25', '#6e4430', '#835639', '#94603d', '#a8714a', '#b9804f', '#c99260', // browns (dirt needs steps)
  '#d9a35f', '#ecc477', '#f6e2a6', '#fff4d6', // ochre -> cream
  '#7d2f2a', '#a84434', '#d0663f', '#e98d52', // reds / oranges
  '#3a4127', '#56602f', '#77823a', '#8f9142', '#a7a64f', '#c2b85e', '#d6cd7a', // warm olive greens
  '#21363b', '#2f5257', '#467570', '#6e9a8a', '#a3c1a6', // muted teal water
  '#f1c49a', '#d7946a', '#a96644', // skin
  '#3b3646', '#5a5468', '#7c7690', '#b7aab4', // dusky slate greys
].map((h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]);

// Redmean colour distance: cheap and close enough to perceptual for this.
function dist(a, b) {
  const rm = (a[0] + b[0]) / 2;
  const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2];
  return (2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db;
}

const memo = new Map();
export function nearest(rgb) {
  const key = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
  let v = memo.get(key);
  if (!v) {
    let best = WARM_PALETTE[0], bd = Infinity;
    for (const p of WARM_PALETTE) {
      const d = dist(rgb, p);
      if (d < bd) { bd = d; best = p; }
    }
    v = best;
    memo.set(key, v);
  }
  return v;
}

export function lockWarm(img) {
  return img.clone().mapColors(nearest);
}
