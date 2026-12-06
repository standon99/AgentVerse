import { canvasFor, sizeForHeight, type Footprint } from './conventions.js';
import { EXAMPLE_DATA } from './example-data.js';
import { decodeRows } from '../grid/encoding.js';
import { PixelGrid } from '../grid/pixel-grid.js';
import { resizeCanvas } from '../grid/toolkit.js';

/** One of the kit's worked examples (assets/custom-art/examples), as encoded rows. */
export interface WorkedExample {
  readonly id: string;
  readonly name: string;
  readonly footprint: Footprint;
  readonly width: number;
  readonly height: number;
  readonly rows: readonly string[];
}

/** The four worked examples: flag on a pole (1x1), signpost (1x1), stone tower (2x2), market cart (2x1). */
export const WORKED_EXAMPLES: readonly WorkedExample[] = EXAMPLE_DATA;

export function exampleGrid(example: WorkedExample): PixelGrid {
  const decoded = decodeRows(example.rows);
  if (!decoded.ok) throw new Error(`worked example ${example.id} is unreadable: ${decoded.problems.join('; ')}`);
  return decoded.grid;
}

/**
 * The example on a kit canvas: the signpost and cart were drawn 48 pixels tall, between the flat
 * and standard heights, so they are padded at the top to the standard canvas. The model then sees
 * every example on exactly the kind of canvas it is asked to fill.
 */
export function exampleOnCanvas(example: WorkedExample): PixelGrid {
  const grid = exampleGrid(example);
  if (sizeForHeight(example.footprint, example.height) !== undefined) return grid;
  const c = canvasFor(example.footprint, 'standard');
  return resizeCanvas(grid, c.width, c.height, 'left');
}
