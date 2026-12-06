import { TRANSPARENT } from '../kit/palette.js';

/** Largest canvas side accepted anywhere (the tallest kit canvas is 224; imports and replies are capped well above). */
export const MAX_GRID_SIDE = 512;

/**
 * An immutable picture of palette indices, rows top to bottom. Every edit in the toolkit returns a
 * new grid, so an editor can keep old ones for undo without copying, and nothing a caller holds
 * changes under it.
 */
export class PixelGrid {
  readonly width: number;
  readonly height: number;
  readonly #px: Uint8Array;

  private constructor(width: number, height: number, px: Uint8Array) {
    this.width = width;
    this.height = height;
    this.#px = px;
  }

  /** A fully transparent grid. */
  static blank(width: number, height: number): PixelGrid {
    checkSize(width, height);
    return new PixelGrid(width, height, new Uint8Array(width * height));
  }

  /** From indices in row-major order (copied). */
  static fromIndices(width: number, height: number, indices: ArrayLike<number>): PixelGrid {
    checkSize(width, height);
    if (indices.length !== width * height) throw new RangeError(`expected ${width * height} indices for ${width}x${height}, got ${indices.length}`);
    const px = new Uint8Array(width * height);
    for (let i = 0; i < px.length; i++) {
      const v = indices[i] ?? 0;
      if (!Number.isInteger(v) || v < 0 || v > 255) throw new RangeError(`index ${String(v)} at ${i} is not 0 to 255`);
      px[i] = v;
    }
    return new PixelGrid(width, height, px);
  }

  /** From rows of indices (`rows[y][x]`), as in the kit's example JSON. Rows must be equally long. */
  static fromRows(rows: readonly (readonly number[])[]): PixelGrid {
    const height = rows.length;
    const width = rows[0]?.length ?? 0;
    const flat: number[] = [];
    rows.forEach((row, y) => {
      if (row.length !== width) throw new RangeError(`row ${y} has ${row.length} cells, expected ${width}`);
      flat.push(...row);
    });
    return PixelGrid.fromIndices(width, height, flat);
  }

  inside(x: number, y: number): boolean {
    return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  /** The index at a pixel; transparent outside the canvas. */
  at(x: number, y: number): number {
    return this.inside(x, y) ? (this.#px[y * this.width + x] ?? TRANSPARENT) : TRANSPARENT;
  }

  /** A copy of the indices, row-major. */
  indices(): Uint8Array {
    return this.#px.slice();
  }

  /** `rows[y][x]`, for JSON and tests. */
  rows(): number[][] {
    const out: number[][] = [];
    for (let y = 0; y < this.height; y++) out.push(Array.from(this.#px.subarray(y * this.width, (y + 1) * this.width)));
    return out;
  }

  equals(other: PixelGrid): boolean {
    if (other.width !== this.width || other.height !== this.height) return false;
    const o = other.#px;
    for (let i = 0; i < this.#px.length; i++) if (this.#px[i] !== o[i]) return false;
    return true;
  }

  /** How many pixels hold each index (index -> count), transparent included. */
  histogram(): Map<number, number> {
    const counts = new Map<number, number>();
    for (const v of this.#px) counts.set(v, (counts.get(v) ?? 0) + 1);
    return counts;
  }

  /** Count of non-transparent pixels. */
  opaqueCount(): number {
    let n = 0;
    for (const v of this.#px) if (v !== TRANSPARENT) n++;
    return n;
  }

  /** Smallest rectangle holding every opaque pixel (inclusive), or null when the grid is empty. */
  bounds(): { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } | null {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.#px[y * this.width + x] === TRANSPARENT) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    }
    return x1 < 0 ? null : { x0, y0, x1, y1 };
  }

  /**
   * Applies a batch of changes to a copy. The toolkit's operations are built on this; `edit` gets a
   * scratch buffer it may write freely, and the result is frozen into a new grid.
   */
  map(edit: (px: Uint8Array, width: number, height: number) => void): PixelGrid {
    const px = this.#px.slice();
    edit(px, this.width, this.height);
    return new PixelGrid(this.width, this.height, px);
  }
}

function checkSize(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_GRID_SIDE || height > MAX_GRID_SIDE) {
    throw new RangeError(`a grid must be 1 to ${MAX_GRID_SIDE} pixels on each side (got ${width}x${height})`);
  }
}
