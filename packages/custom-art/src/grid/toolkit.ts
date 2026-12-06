// The pixel editor's operations: pure functions from a grid to a new grid. Coordinates outside the
// canvas are ignored (a line may start off-canvas), so the UI never has to clip first.

import { canvasFor, type CanvasSize, type Footprint } from '../kit/conventions.js';
import { OUTLINE_INDEX, OUTLINE_INDICES, TRANSPARENT } from '../kit/palette.js';
import { PixelGrid } from './pixel-grid.js';

export function setPixel(grid: PixelGrid, x: number, y: number, index: number): PixelGrid {
  if (!grid.inside(x, y) || grid.at(x, y) === index) return grid;
  return grid.map((px, w) => {
    px[y * w + x] = index;
  });
}

/** Every pixel of a Bresenham line, both ends included (also off-canvas ones). */
export function linePoints(x0: number, y0: number, x1: number, y1: number): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  let x = Math.round(x0);
  let y = Math.round(y0);
  const tx = Math.round(x1);
  const ty = Math.round(y1);
  const dx = Math.abs(tx - x);
  const dy = -Math.abs(ty - y);
  const sx = x < tx ? 1 : -1;
  const sy = y < ty ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    points.push({ x, y });
    if (x === tx && y === ty) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
  return points;
}

export function drawLine(grid: PixelGrid, x0: number, y0: number, x1: number, y1: number, index: number): PixelGrid {
  const points = linePoints(x0, y0, x1, y1);
  return grid.map((px, w, h) => {
    for (const p of points) if (p.x >= 0 && p.y >= 0 && p.x < w && p.y < h) px[p.y * w + p.x] = index;
  });
}

/** A rectangle between two corners (inclusive, in any order): its outline, or filled. */
export function drawRect(grid: PixelGrid, x0: number, y0: number, x1: number, y1: number, index: number, options: { readonly filled?: boolean } = {}): PixelGrid {
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  const top = Math.min(y0, y1);
  const bottom = Math.max(y0, y1);
  return grid.map((px, w, h) => {
    for (let y = Math.max(0, top); y <= Math.min(h - 1, bottom); y++) {
      for (let x = Math.max(0, left); x <= Math.min(w - 1, right); x++) {
        const edge = x === left || x === right || y === top || y === bottom;
        if (options.filled === true || edge) px[y * w + x] = index;
      }
    }
  });
}

/** Fills the 4-connected area of the colour under (x, y). Filling with the same colour changes nothing. */
export function floodFill(grid: PixelGrid, x: number, y: number, index: number): PixelGrid {
  if (!grid.inside(x, y)) return grid;
  const target = grid.at(x, y);
  if (target === index) return grid;
  return grid.map((px, w, h) => {
    const stack = [y * w + x];
    while (stack.length > 0) {
      const i = stack.pop() as number;
      if (px[i] !== target) continue;
      px[i] = index;
      const cx = i % w;
      const cy = (i - cx) / w;
      if (cx > 0) stack.push(i - 1);
      if (cx < w - 1) stack.push(i + 1);
      if (cy > 0) stack.push(i - w);
      if (cy < h - 1) stack.push(i + w);
    }
  });
}

/** Every pixel of one colour becomes another, wherever it is. */
export function replaceColour(grid: PixelGrid, from: number, to: number): PixelGrid {
  if (from === to) return grid;
  return grid.map((px) => {
    for (let i = 0; i < px.length; i++) if (px[i] === from) px[i] = to;
  });
}

export function flipHorizontal(grid: PixelGrid): PixelGrid {
  return grid.map((px, w, h) => {
    const src = px.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[y * w + x] = src[y * w + (w - 1 - x)] ?? 0;
  });
}

export function flipVertical(grid: PixelGrid): PixelGrid {
  return grid.map((px, w, h) => {
    const src = px.slice();
    for (let y = 0; y < h; y++) px.set(src.subarray((h - 1 - y) * w, (h - y) * w), y * w);
  });
}

/**
 * Makes the picture symmetric by copying one half onto the other, mirrored: the quickest way to
 * draw a fountain, a gate or a tent. `leftToRight` keeps the left half.
 */
export function mirror(grid: PixelGrid, direction: 'leftToRight' | 'rightToLeft' | 'topToBottom' | 'bottomToTop'): PixelGrid {
  return grid.map((px, w, h) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const mx = w - 1 - x;
        const my = h - 1 - y;
        if (direction === 'leftToRight' && x > mx) px[y * w + x] = px[y * w + mx] ?? 0;
        if (direction === 'rightToLeft' && x < mx) px[y * w + x] = px[y * w + mx] ?? 0;
        if (direction === 'topToBottom' && y > my) px[y * w + x] = px[my * w + x] ?? 0;
        if (direction === 'bottomToTop' && y < my) px[y * w + x] = px[my * w + x] ?? 0;
      }
    }
  });
}

/** Moves the picture by whole pixels. `wrap` brings what leaves one side in at the other; `clip` drops it. */
export function shift(grid: PixelGrid, dx: number, dy: number, mode: 'wrap' | 'clip' = 'clip'): PixelGrid {
  if (dx === 0 && dy === 0) return grid;
  return grid.map((px, w, h) => {
    const src = px.slice();
    px.fill(TRANSPARENT);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let nx = x + dx;
        let ny = y + dy;
        if (mode === 'wrap') {
          nx = ((nx % w) + w) % w;
          ny = ((ny % h) + h) % h;
        } else if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        px[ny * w + nx] = src[y * w + x] ?? 0;
      }
    }
  });
}

export function clear(grid: PixelGrid): PixelGrid {
  return PixelGrid.blank(grid.width, grid.height);
}

/**
 * Puts the picture on a canvas of another size, keeping its bottom on the bottom edge (the
 * ground line) and its middle in the middle (`centre`, default) or its left edge on the left edge
 * (`left`, which keeps the anchor tile in place). What no longer fits is cut off.
 */
export function resizeCanvas(grid: PixelGrid, width: number, height: number, align: 'centre' | 'left' = 'centre'): PixelGrid {
  if (width === grid.width && height === grid.height) return grid;
  const ox = align === 'left' ? 0 : Math.floor((width - grid.width) / 2);
  const oy = height - grid.height;
  const out = new Uint8Array(width * height);
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const nx = x + ox;
      const ny = y + oy;
      if (nx >= 0 && ny >= 0 && nx < width && ny < height) out[ny * width + nx] = grid.at(x, y);
    }
  }
  return PixelGrid.fromIndices(width, height, out);
}

/** `resizeCanvas` to the kit's canvas for another footprint and size class. */
export function resizeToFootprint(grid: PixelGrid, footprint: Footprint, size: CanvasSize, align: 'centre' | 'left' = 'centre'): PixelGrid {
  const c = canvasFor(footprint, size);
  return resizeCanvas(grid, c.width, c.height, align);
}

const NEIGHBOURS_4: readonly (readonly [number, number])[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const NEIGHBOURS_8: readonly (readonly [number, number])[] = [...NEIGHBOURS_4, [1, 1], [1, -1], [-1, 1], [-1, -1]];

/**
 * Adds the kit's one-pixel outline around the silhouette: every transparent pixel next to a
 * coloured pixel becomes the outline colour. Pixels already in the outline ramp count as an
 * outline, so running it twice adds nothing, and outlined art is left as it is. Nothing drawn is
 * changed; the outline only takes transparent pixels (where the art touches the canvas edge there
 * is no room, which `checkConventions` reports).
 */
export function autoOutline(grid: PixelGrid, options: { readonly colour?: number; readonly diagonals?: boolean } = {}): PixelGrid {
  const colour = options.colour ?? OUTLINE_INDEX;
  const around = options.diagonals === true ? NEIGHBOURS_8 : NEIGHBOURS_4;
  return grid.map((px, w, h) => {
    const src = px.slice();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (src[y * w + x] !== TRANSPARENT) continue;
        const touches = around.some(([dx, dy]) => {
          const v = grid.at(x + dx, y + dy);
          return v !== TRANSPARENT && !OUTLINE_INDICES.has(v);
        });
        if (touches) px[y * w + x] = colour;
      }
    }
  });
}

/**
 * How much of the silhouette's edge is outlined: of the coloured pixels next to transparency (or
 * the canvas edge), the share in the outline ramp, or next to one. 1 for a fully outlined piece.
 */
export function outlineCoverage(grid: PixelGrid): number {
  let edge = 0;
  let outlined = 0;
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      const v = grid.at(x, y);
      if (v === TRANSPARENT) continue;
      const open = NEIGHBOURS_4.some(([dx, dy]) => grid.at(x + dx, y + dy) === TRANSPARENT);
      if (!open) continue;
      edge++;
      if (OUTLINE_INDICES.has(v)) outlined++;
    }
  }
  return edge === 0 ? 0 : outlined / edge;
}
