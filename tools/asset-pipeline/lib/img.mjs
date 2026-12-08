// Minimal RGBA image helpers on top of pngjs. Everything is nearest-neighbour;
// no smoothing ever happens, so pixel art stays crisp.
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';

export class Img {
  constructor(w, h, data) {
    this.w = w;
    this.h = h;
    this.data = data || Buffer.alloc(w * h * 4);
  }
  static load(file) {
    return Img.fromPng(fs.readFileSync(file));
  }
  /** Decodes PNG bytes to RGBA pixels. */
  static fromPng(bytes) {
    const png = PNG.sync.read(bytes);
    return new Img(png.width, png.height, png.data);
  }
  save(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, this.toPng());
  }
  /** Encodes the image with the pipeline's PNG settings. */
  toPng() {
    const png = new PNG({ width: this.w, height: this.h });
    this.data.copy(png.data);
    return PNG.sync.write(png, { deflateLevel: 9, filterType: -1 });
  }
  idx(x, y) {
    return (y * this.w + x) * 4;
  }
  get(x, y) {
    const i = this.idx(x, y);
    const d = this.data;
    return [d[i], d[i + 1], d[i + 2], d[i + 3]];
  }
  set(x, y, r, g, b, a = 255) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = this.idx(x, y);
    this.data[i] = r;
    this.data[i + 1] = g;
    this.data[i + 2] = b;
    this.data[i + 3] = a;
  }
  // Alpha-composite one pixel over the destination.
  blendPx(x, y, r, g, b, a) {
    if (a === 0 || x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = this.idx(x, y);
    const d = this.data;
    if (a === 255) {
      d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
      return;
    }
    const da = d[i + 3] / 255;
    const sa = a / 255;
    const oa = sa + da * (1 - sa);
    d[i] = Math.round((r * sa + d[i] * da * (1 - sa)) / oa);
    d[i + 1] = Math.round((g * sa + d[i + 1] * da * (1 - sa)) / oa);
    d[i + 2] = Math.round((b * sa + d[i + 2] * da * (1 - sa)) / oa);
    d[i + 3] = Math.round(oa * 255);
  }
  fill(r, g, b, a = 255) {
    for (let i = 0; i < this.data.length; i += 4) {
      this.data[i] = r; this.data[i + 1] = g; this.data[i + 2] = b; this.data[i + 3] = a;
    }
    return this;
  }
  fillRect(x, y, w, h, r, g, b, a = 255) {
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) this.blendPx(xx, yy, r, g, b, a);
  }
  // Draw src region (sx,sy,sw,sh) at (dx,dy), alpha-blended. flipX mirrors it.
  draw(src, sx, sy, sw, sh, dx, dy, { flipX = false, opacity = 1 } = {}) {
    for (let y = 0; y < sh; y++) {
      const syy = sy + y;
      if (syy < 0 || syy >= src.h) continue;
      for (let x = 0; x < sw; x++) {
        const sxx = sx + (flipX ? sw - 1 - x : x);
        if (sxx < 0 || sxx >= src.w) continue;
        const i = src.idx(sxx, syy);
        const a = Math.round(src.data[i + 3] * opacity);
        if (a) this.blendPx(dx + x, dy + y, src.data[i], src.data[i + 1], src.data[i + 2], a);
      }
    }
  }
  drawAll(src, dx, dy, opts) {
    this.draw(src, 0, 0, src.w, src.h, dx, dy, opts);
  }
  crop(x, y, w, h) {
    const out = new Img(w, h);
    out.draw(this, x, y, w, h, 0, 0);
    return out;
  }
  // Integer nearest-neighbour upscale.
  scale(k) {
    const out = new Img(this.w * k, this.h * k);
    for (let y = 0; y < out.h; y++)
      for (let x = 0; x < out.w; x++) {
        const si = this.idx((x / k) | 0, (y / k) | 0);
        const di = out.idx(x, y);
        this.data.copy(out.data, di, si, si + 4);
      }
    return out;
  }
  clone() {
    return new Img(this.w, this.h, Buffer.from(this.data));
  }
  // Map every opaque-ish pixel through fn([r,g,b]) -> [r,g,b].
  mapColors(fn) {
    for (let i = 0; i < this.data.length; i += 4) {
      if (this.data[i + 3] === 0) continue;
      const [r, g, b] = fn([this.data[i], this.data[i + 1], this.data[i + 2]]);
      this.data[i] = r; this.data[i + 1] = g; this.data[i + 2] = b;
    }
    return this;
  }
  isEmpty(x, y, w, h) {
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) {
        if (xx < 0 || yy < 0 || xx >= this.w || yy >= this.h) continue;
        if (this.data[this.idx(xx, yy) + 3]) return false;
      }
    return true;
  }
}

// Cache of loaded images by absolute path.
const cache = new Map();
export function load(file) {
  if (!cache.has(file)) {
    if (!fs.existsSync(file)) throw new Error(`Missing asset: ${file}`);
    cache.set(file, Img.load(file));
  }
  return cache.get(file);
}
