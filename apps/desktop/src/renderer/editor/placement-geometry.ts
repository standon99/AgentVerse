import type { EditorPlacement, PlaceableInfo, PlacementMode, TilePoint } from '@agentverse/protocol';

/** The simulation's limits on a rectangle (a farm plot), in tiles each way. */
export const MIN_RECT = 2;
export const MAX_RECT = 8;

/**
 * The top-left tile of a footprint that has the cursor on its middle, as the simulation's own
 * "near" search centres it: a 2 by 2 hangs from the cursor tile, a 4 by 3 has it one in from the corner.
 */
export function footprintAnchor(cursor: TilePoint, w: number, h: number): TilePoint {
  return { x: cursor.x - Math.floor((w - 1) / 2), y: cursor.y - Math.floor((h - 1) / 2) };
}

/** Every tile of a footprint at a top-left tile. */
export function footprintTiles(at: TilePoint, w: number, h: number): TilePoint[] {
  const tiles: TilePoint[] = [];
  for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) tiles.push({ x: at.x + dx, y: at.y + dy });
  return tiles;
}

export interface RectDrag {
  readonly at: TilePoint;
  readonly size: { readonly w: number; readonly h: number };
  /** The drag was longer than a plot can be, and was cut at the start corner. */
  readonly clamped: boolean;
}

/**
 * The area dragged from one corner to another. Sizes are cut to what a plot may be, growing from
 * the corner where the drag started. A press and release on one tile (no drag) gives the kind's
 * usual size around that tile.
 */
export function rectFromDrag(start: TilePoint, end: TilePoint, usual: { readonly w: number; readonly h: number }): RectDrag {
  if (start.x === end.x && start.y === end.y) {
    return { at: footprintAnchor(start, usual.w, usual.h), size: { w: usual.w, h: usual.h }, clamped: false };
  }
  const span = (a: number, b: number): { at: number; size: number; clamped: boolean } => {
    const wanted = Math.abs(b - a) + 1;
    const size = Math.min(MAX_RECT, Math.max(MIN_RECT, wanted));
    return { at: b >= a ? a : a - size + 1, size, clamped: wanted > MAX_RECT };
  };
  const sx = span(start.x, end.x);
  const sy = span(start.y, end.y);
  return { at: { x: sx.at, y: sy.at }, size: { w: sx.size, h: sy.size }, clamped: sx.clamped || sy.clamped };
}

/** The tiles the dragged area covers: the same as `rectFromDrag`'s. */
export function rectTiles(drag: RectDrag): TilePoint[] {
  return footprintTiles(drag.at, drag.size.w, drag.size.h);
}

/** The area between two tiles, both included, whichever way round they are. */
export function areaBetween(a: TilePoint, b: TilePoint): { x0: number; y0: number; x1: number; y1: number } {
  return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) };
}

/**
 * What to ask the simulation for, given how the thing is being placed, the tile where the press
 * began and the tile under the cursor now. For a single thing both are the same cursor tile.
 */
export function placementFor(entry: PlaceableInfo, mode: PlacementMode, start: TilePoint, end: TilePoint): EditorPlacement {
  switch (mode) {
    case 'line':
      return { placeable: entry.id, from: start, to: end };
    case 'perimeter':
      return { placeable: entry.id, around: areaBetween(start, end) };
    case 'rectangle': {
      const drag = rectFromDrag(start, end, entry.footprint);
      return { placeable: entry.id, at: drag.at, size: drag.size };
    }
    case 'water':
      return { placeable: entry.id, at: end };
    case 'single':
      return { placeable: entry.id, at: footprintAnchor(end, entry.footprint.w, entry.footprint.h) };
  }
}

/** A stable text for a placement, to tell whether two are the same question. */
export function placementKey(request: EditorPlacement): string {
  const p = (t: TilePoint | undefined): string => (t ? `${t.x},${t.y}` : '-');
  const a = request.around;
  const along = request.along?.map((t) => `${t.x},${t.y}`).join(';') ?? '';
  return [request.placeable, p(request.at), p(request.from), p(request.to), request.size ? `${request.size.w}x${request.size.h}` : '-', a ? `${a.x0},${a.y0},${a.x1},${a.y1}` : '-', along].join('|');
}

/**
 * A dam is one straight line from end to end: each tile of it is a whole dam, so it is not laid
 * tile by tile. Every other one-tile run (a road, a fence, a wall) follows the pointer.
 */
const STRAIGHT_ONLY = new Set(['dam', 'great_dam']);

/** Whether this line is laid by dragging across tiles, one piece each, rather than from end to end. */
export function laysByStroke(entry: PlaceableInfo, mode: PlacementMode): boolean {
  return mode === 'line' && entry.footprint.w === 1 && entry.footprint.h === 1 && entry.feature !== 'dam' && !STRAIGHT_ONLY.has(entry.id);
}

/** Whether placing in this mode takes a press, a drag and a release rather than one click. */
export function isDrawn(mode: PlacementMode): boolean {
  return mode === 'line' || mode === 'rectangle' || mode === 'perimeter';
}

/**
 * Where a feature lands when dragged: the tile under the cursor less how far into the footprint
 * it was picked up, so a big building keeps the same grip.
 */
export function dropTopLeft(cursor: TilePoint, grip: TilePoint): TilePoint {
  return { x: cursor.x - grip.x, y: cursor.y - grip.y };
}
