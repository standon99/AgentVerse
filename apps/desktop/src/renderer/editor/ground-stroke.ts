import type { TilePoint } from '@agent-village/protocol';

/**
 * The tiles on the straight line from one tile to another, both ends included, in order. A fast
 * drag gives pointer samples several tiles apart; joining them leaves no gap in the stroke.
 * (Bresenham's line: every step moves one tile sideways, one up or down, or both.)
 */
export function tilesBetween(from: TilePoint, to: TilePoint): TilePoint[] {
  const tiles: TilePoint[] = [];
  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  const stepX = from.x < to.x ? 1 : -1;
  const stepY = from.y < to.y ? 1 : -1;
  let x = from.x;
  let y = from.y;
  let error = dx - dy;
  for (;;) {
    tiles.push({ x, y });
    if (x === to.x && y === to.y) return tiles;
    const doubled = 2 * error;
    if (doubled > -dy) {
      error -= dy;
      x += stepX;
    }
    if (doubled < dx) {
      error += dx;
      y += stepY;
    }
  }
}

/** Where one painting stroke has got to: the tile last reached, and the tiles already sent to be painted. */
export interface Stroke {
  last: TilePoint;
  readonly sent: Set<string>;
}

const keyOf = (tile: TilePoint): string => `${tile.x},${tile.y}`;

/** Starts a stroke on one tile; that tile is the first to paint. */
export function startStroke(tile: TilePoint): { stroke: Stroke; tiles: TilePoint[] } {
  return { stroke: { last: tile, sent: new Set([keyOf(tile)]) }, tiles: [tile] };
}

/**
 * Carries a stroke on to a new pointer sample: the tiles of the line from where it was that have
 * not been sent yet, in order. A tile the pointer passes over twice is painted once.
 */
export function extendStroke(stroke: Stroke, to: TilePoint): TilePoint[] {
  const fresh = tilesBetween(stroke.last, to).filter((tile) => !stroke.sent.has(keyOf(tile)));
  for (const tile of fresh) stroke.sent.add(keyOf(tile));
  stroke.last = to;
  return fresh;
}
