/** A tile coordinate. Tiles are unit squares; x grows east, y grows south. */
export interface Point {
  readonly x: number;
  readonly y: number;
}

export type Direction = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

export interface Offset {
  readonly dir: Direction;
  readonly dx: number;
  readonly dy: number;
}

/** The four orthogonal neighbours. Water flows only along these, so it never leaks through diagonal gaps. */
export const ORTHOGONAL: readonly Offset[] = [
  { dir: 'n', dx: 0, dy: -1 },
  { dir: 'e', dx: 1, dy: 0 },
  { dir: 's', dx: 0, dy: 1 },
  { dir: 'w', dx: -1, dy: 0 },
];

/** All eight neighbours, orthogonal first so ties in searches prefer straight steps. */
export const ALL_DIRECTIONS: readonly Offset[] = [
  ...ORTHOGONAL,
  { dir: 'ne', dx: 1, dy: -1 },
  { dir: 'se', dx: 1, dy: 1 },
  { dir: 'sw', dx: -1, dy: 1 },
  { dir: 'nw', dx: -1, dy: -1 },
];

/** The compass direction from `a` towards `b`; `s` when they coincide (facing the viewer). */
export function directionTowards(a: Point, b: Point): Direction {
  const dx = Math.sign(b.x - a.x);
  const dy = Math.sign(b.y - a.y);
  return ALL_DIRECTIONS.find((o) => o.dx === dx && o.dy === dy)?.dir ?? 's';
}

/** King-move distance: the number of 8-directional steps ignoring obstacles. */
export function chebyshev(a: Point, b: Point): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/** Exact cost of an unobstructed 8-directional walk with diagonal steps costing sqrt(2). */
export function octile(a: Point, b: Point): number {
  const dx = Math.abs(a.x - b.x);
  const dy = Math.abs(a.y - b.y);
  return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
}

export function samePoint(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

export function formatPoint(p: Point): string {
  return `${p.x},${p.y}`;
}

/** An axis-aligned rectangle of tiles, inclusive of both corners. */
export interface Rect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

export function rectContains(r: Rect, p: Point): boolean {
  return p.x >= r.x0 && p.x <= r.x1 && p.y >= r.y0 && p.y <= r.y1;
}

export function normalizeRect(r: Rect): Rect {
  return { x0: Math.min(r.x0, r.x1), y0: Math.min(r.y0, r.y1), x1: Math.max(r.x0, r.x1), y1: Math.max(r.y0, r.y1) };
}
