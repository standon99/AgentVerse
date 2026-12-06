export interface PackItem {
  readonly width: number;
  readonly height: number;
}

export interface PackPlacement {
  readonly x: number;
  readonly y: number;
}

/**
 * Places rectangles in rows ("shelves") of a sheet `width` wide, tallest first so rows waste
 * little space, with `gap` pixels between them so nearest-neighbour sampling never bleeds a
 * neighbour into a sprite. Returns a placement per item in the original order and the height used.
 */
export function shelfPack(items: readonly PackItem[], width: number, gap = 1): { placements: PackPlacement[]; height: number } {
  const order = items.map((item, index) => ({ item, index })).sort((a, b) => b.item.height - a.item.height || b.item.width - a.item.width);
  const placements: PackPlacement[] = new Array<PackPlacement>(items.length);
  let x = 0;
  let y = 0;
  let shelf = 0;
  for (const { item, index } of order) {
    if (item.width > width) {
      throw new Error(`An image ${item.width} pixels wide does not fit a sheet ${width} wide`);
    }
    if (x + item.width > width) {
      y += shelf + gap;
      x = 0;
      shelf = 0;
    }
    placements[index] = { x, y };
    x += item.width + gap;
    shelf = Math.max(shelf, item.height);
  }
  return { placements, height: y + shelf };
}
