import type { Point } from '../core/geometry.js';
import { beside, key, straight, type StarterBuilder } from './starter-builder.js';
import { inSquare, offset } from './starter-site.js';

export function polyline(turns: readonly Point[]): Point[] {
  return turns.flatMap((turn, index) => index === 0 ? [turn] : straight(turns[index - 1]!, turn).slice(1));
}

export function buildStreets(builder: StarterBuilder): void {
  const at = (x: number, y: number): Point => offset(builder.square, x, y);
  const streets = [
    [[[-4, 1], [-9, 1], [-9, -2], [-12, -2]], [[-4, 1], [-7, 1], [-7, -2], [-11, -2]]],
    [[[3, 4], [7, 4], [7, 1], [11, 1]], [[3, 4], [5, 4], [5, 7], [9, 7]]],
    [[[-2, 5], [-2, 10], [2, 10], [2, 15]], [[-2, 5], [-2, 8], [-6, 8], [-6, 13]],
      [[-2, 5], [-2, 7], [2, 7], [2, 12]], [[-3, 5], [-3, 8], [-7, 8], [-7, 12]],
      [[2, 5], [2, 8], [5, 8], [5, 12]], [[1, 5], [1, 7], [4, 7], [4, 11]],
      [[-3, 5], [-3, 7], [-6, 7], [-6, 11]]],
  ];
  for (const choices of streets) {
    const routes = choices.map((route) => polyline(route.map(([x, y]) => at(x!, y!))));
    const path = routes.flatMap((route) => [route, route.slice(0, -2), route.slice(0, -4)])
      .find((route) => route.length > 3 && builder.canPave(route));
    if (path === undefined) builder.skip('road', 'no dry dogleg for this square exit');
    else builder.road(path);
  }
}

export function joinStreets(builder: StarterBuilder): void {
  const at = (x: number, y: number): Point => offset(builder.square, x, y);
  for (const column of [-9, -7]) for (const row of [8, 7, 10]) {
    const turns = [at(column, 1), at(column, row), at(-2, row)];
    const path = polyline(turns);
    if (!builder.roads.has(key(path[0]!)) || !builder.roads.has(key(path.at(-1)!))) continue;
    if (builder.canPave(path)) {
      builder.road(path);
      return;
    }
  }
}

export function furnishStreets(builder: StarterBuilder): void {
  const { world, roads, square } = builder;
  const connected = (p: Point): boolean => roads.has(key(p)) || world.map.featureAt(p.x, p.y)?.kind === 'bridge';
  const lamps: Point[] = [];
  for (const point of roads.values()) {
    if (inSquare(square, point) || beside(point).some((p) => inSquare(square, p))) continue;
    const neighbours = beside(point).filter(connected);
    const verge = beside(point).flatMap((p) => [p, ...beside(p)])
      .filter((p) => !inSquare(square, p) && !connected(p));
    if (neighbours.length !== 2 || neighbours.some((p) => world.map.featureAt(p.x, p.y)?.kind === 'bridge')) {
      builder.stand('signpost', verge, 'no free verge at the road junction or end');
    }
    const bend = neighbours.length === 2 && neighbours[0]!.x !== neighbours[1]!.x &&
      neighbours[0]!.y !== neighbours[1]!.y;
    if ((!bend && neighbours.length < 3) || lamps.some((p) => Math.abs(p.x - point.x) + Math.abs(p.y - point.y) < 5)) continue;
    const lamp = builder.stand('lamp_post', verge.filter((p) => beside(p).some(connected)), 'no clear verge at the bend or junction');
    if (lamp !== undefined) lamps.push(lamp);
  }
}
