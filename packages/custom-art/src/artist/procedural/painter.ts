import { OUTLINE_INDEX, TRANSPARENT } from '../../kit/palette.js';
import { PixelGrid } from '../../grid/pixel-grid.js';
import { autoOutline } from '../../grid/toolkit.js';

/** A material: palette indices from dark to light, used as shading steps. */
export type Material = readonly number[];

/** The step of a material for a light level from 0 (darkest) to 1 (lightest). */
export function tone(material: Material, level: number): number {
  const n = material.length;
  const i = Math.max(0, Math.min(n - 1, Math.round(level * (n - 1))));
  return material[i] ?? OUTLINE_INDEX;
}

/** Inclusive rectangle. */
export interface Rect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export type Inside = (x: number, y: number) => boolean;
export type Colour = (x: number, y: number) => number;

export interface PartOptions {
  /** Draw a one-pixel outline just inside the part's edge (the kit's look: every part is outlined). Default true. */
  readonly outline?: boolean;
  /** Outline colour; default the kit's outline. Inner parts may use a dark ramp step instead (selective outline). */
  readonly outlineColour?: number;
  /** Which edges get the outline; default all. Leaving the bottom open joins a part to what is under it. */
  readonly openBottom?: boolean;
  readonly openTop?: boolean;
}

/**
 * A mutable drawing surface for the procedural artist. Everything is drawn as "parts": a shape
 * (a test for whether a pixel is inside), a colour per pixel, and an outline just inside the
 * shape's edge, which is how the kit's worked examples are built: each merlon, board and wheel
 * carries its own dark edge.
 */
export class Painter {
  readonly width: number;
  readonly height: number;
  private readonly px: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.px = new Uint8Array(width * height);
  }

  get(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return TRANSPARENT;
    return this.px[y * this.width + x] ?? TRANSPARENT;
  }

  set(x: number, y: number, index: number): void {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= this.width || yi >= this.height) return;
    this.px[yi * this.width + xi] = index;
  }

  /** Sets a pixel only where something is already drawn (details on a surface). */
  paint(x: number, y: number, index: number): void {
    if (this.get(Math.round(x), Math.round(y)) !== TRANSPARENT) this.set(x, y, index);
  }

  rect(x0: number, y0: number, x1: number, y1: number, index: number): void {
    for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) this.set(x, y, index);
  }

  /** A filled shape with an optional outline just inside its edge. */
  part(box: Rect, inside: Inside, colour: Colour, options: PartOptions = {}): void {
    const outline = options.outline ?? true;
    const edge = options.outlineColour ?? OUTLINE_INDEX;
    for (let y = Math.floor(box.y0); y <= Math.ceil(box.y1); y++) {
      for (let x = Math.floor(box.x0); x <= Math.ceil(box.x1); x++) {
        if (!inside(x, y)) continue;
        let border = false;
        if (outline) {
          border = !inside(x - 1, y) || !inside(x + 1, y) || (!inside(x, y - 1) && options.openTop !== true) || (!inside(x, y + 1) && options.openBottom !== true);
        }
        this.set(x, y, border ? edge : colour(x, y));
      }
    }
  }

  /** An outlined box whose front is lit from the left: `material` steps across the width. */
  box(r: Rect, material: Material, options: PartOptions & { readonly light?: (u: number, v: number) => number } = {}): void {
    const w = Math.max(1, r.x1 - r.x0);
    const h = Math.max(1, r.y1 - r.y0);
    const light = options.light ?? ((u: number) => 0.9 - u * 0.75);
    this.part(r, (x, y) => x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1, (x, y) => tone(material, light((x - r.x0) / w, (y - r.y0) / h)), options);
  }

  /** Filled ellipse; `colour` gets the normalised offset from the centre (-1 to 1 on each axis). */
  ellipse(cx: number, cy: number, rx: number, ry: number, colour: (nx: number, ny: number, x: number, y: number) => number, options: PartOptions = {}): void {
    const inside: Inside = (x, y) => ellipseInside(x, y, cx, cy, rx, ry);
    this.part({ x0: cx - rx - 1, y0: cy - ry - 1, x1: cx + rx + 1, y1: cy + ry + 1 }, inside, (x, y) => colour((x - cx) / rx, (y - cy) / ry, x, y), options);
  }

  /** A lit sphere-ish blob (canopies, fruit, sacks): light from the upper left. */
  blob(cx: number, cy: number, rx: number, ry: number, material: Material, options: PartOptions & { readonly bias?: number } = {}): void {
    const bias = options.bias ?? 0;
    this.ellipse(cx, cy, rx, ry, (nx, ny) => tone(material, sphereLight(nx, ny) + bias), options);
  }

  /** A convex polygon (triangles for roofs and flames, trapezoids for pedestals). */
  polygon(points: readonly (readonly [number, number])[], colour: Colour, options: PartOptions = {}): void {
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const inside: Inside = (x, y) => pointInPolygon(x + 0.5, y + 0.5, points);
    this.part({ x0: Math.min(...xs) - 1, y0: Math.min(...ys) - 1, x1: Math.max(...xs) + 1, y1: Math.max(...ys) + 1 }, inside, colour, options);
  }

  /** A straight line of one colour (Bresenham). */
  line(x0: number, y0: number, x1: number, y1: number, index: number, only: 'any' | 'onPaint' = 'any'): void {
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
      if (only === 'onPaint') this.paint(x, y, index);
      else this.set(x, y, index);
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
  }

  /** The finished picture, with the kit's outline closed around anything a part left open. */
  toGrid(): PixelGrid {
    return autoOutline(PixelGrid.fromIndices(this.width, this.height, this.px));
  }
}

export function ellipseInside(x: number, y: number, cx: number, cy: number, rx: number, ry: number): boolean {
  const dx = (x + 0.5 - (cx + 0.5)) / Math.max(0.5, rx + 0.5);
  const dy = (y + 0.5 - (cy + 0.5)) / Math.max(0.5, ry + 0.5);
  return dx * dx + dy * dy <= 1;
}

/** Light on a sphere from the upper left and slightly in front, as a level from 0 to 1. */
export function sphereLight(nx: number, ny: number): number {
  const nz = Math.sqrt(Math.max(0, 1 - Math.min(1, nx * nx + ny * ny)));
  const l = -0.55 * nx - 0.6 * ny + 0.58 * nz;
  return Math.max(0, Math.min(1, 0.45 + l * 0.6));
}

/** Light across a cylinder (posts, barrels, towers): brightest left of centre, darkest at the right edge. */
export function cylinderLight(u: number): number {
  // u from 0 (left edge) to 1 (right edge)
  const peak = 0.3;
  const d = u < peak ? (peak - u) / peak : (u - peak) / (1 - peak);
  return Math.max(0, Math.min(1, u < peak ? 0.95 - d * 0.35 : 0.95 - d * 0.95));
}

function pointInPolygon(x: number, y: number, pts: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i] ?? [0, 0];
    const [xj, yj] = pts[j] ?? [0, 0];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
