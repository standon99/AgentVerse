import type { Point } from '../core/geometry.js';
import { distance, tiles } from './clear-village.js';
import { door, type Plot } from './starter-plots.js';
import type { Crossing } from './starter-water.js';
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

function roadNeighbours(builder: StarterBuilder, point: Point): Point[] {
  return beside(point).filter((p) => builder.roads.has(key(p)) ||
    builder.world.map.featureAt(p.x, p.y)?.kind === 'bridge');
}

export function trimRoadStubs(builder: StarterBuilder, source: StarterBuilder['world']): void {
  const { world, roads, square } = builder;
  const doors = new Set(world.features().flatMap((f) => world.placeables.get(f.kind)?.siting.some(({ rule }) =>
    rule.type === 'front_clear') ? tiles(offset(f, 0, f.h), f.w).map(key) : []));
  const removed = new Set<string>();
  for (const [id, point] of roads) {
    if (inSquare(square, point) || roadNeighbours(builder, point).length !== 1) continue;
    const destination = [point, ...beside(point)].some((p) => doors.has(key(p)) ||
      ['bridge', 'mine', 'dam', 'great_dam', 'gate'].includes(world.map.featureAt(p.x, p.y)?.kind ?? '') ||
      world.map.groundAt(p.x, p.y) === 'dirt');
    if (destination) continue;
    const branch = [point];
    let next = roadNeighbours(builder, point)[0]!;
    while (branch.length < 3 && roadNeighbours(builder, next).length === 2) {
      const previous = branch.at(-1)!;
      branch.push(next);
      next = roadNeighbours(builder, next).find((p) => key(p) !== key(previous))!;
    }
    if (branch.length >= 3 || branch.some((p) => doors.has(key(p)))) continue;
    if (world.applyUserEdit({ type: 'setGround', ...point, ground: source.map.groundAt(point.x, point.y) }).ok) {
      roads.delete(id);
      removed.add(id);
    }
  }
  for (let index = builder.placed.length - 1; index >= 0; index--) {
    const entry = builder.placed[index]!;
    if (entry.id !== 'road') continue;
    const kept = entry.tiles.filter((p) => !removed.has(key(p)));
    if (kept.length === 0) builder.placed.splice(index, 1);
    else builder.placed[index] = { ...entry, tiles: kept };
  }
}

export function furnishStreets(builder: StarterBuilder, quarters: readonly Plot[], crossing?: Crossing): void {
  const { world, roads, square } = builder;
  const connected = (p: Point): boolean => roads.has(key(p)) || world.map.featureAt(p.x, p.y)?.kind === 'bridge';
  const junctions = [...roads.values()].filter((p) =>
    !inSquare(square, p) && !beside(p).some((q) => inSquare(square, q)) && roadNeighbours(builder, p).length >= 3);
  const doors = world.features().flatMap((f) => world.placeables.get(f.kind)?.siting.some(({ rule }) =>
    rule.type === 'front_clear') ? [door(f)] : []);
  const exits = [...roads.values()].filter((p) => !inSquare(square, p) && roadNeighbours(builder, p).length === 1 &&
    doors.every((q) => distance(p, q) > 1));
  const verge = (p: Point): Point[] => beside(p).filter((q) => !inSquare(square, q) && !connected(q));
  const place = (id: string, groups: readonly Point[][], cap: number): void => {
    const placed: Point[] = [];
    for (const group of groups) {
      if (placed.length >= cap) break;
      const options = group.filter((p) => placed.every((q) => distance(p, q) > 4));
      const at = options.find((p) => builder.canStand(id, p));
      if (at !== undefined && builder.stand(id, [at]) !== undefined) placed.push(at);
    }
  };
  place('signpost', [...exits, ...junctions].map(verge), 8);
  const corners = [[-4, 0], [3, 0], [-4, 5], [3, 5]].map(([x, y]) => verge(offset(square, x!, y!)));
  const publicDoors = quarters.filter(({ id }) => ['tavern', 'shop', 'storehouse'].includes(id)).map(door);
  const bridgeEnds = crossing ? [crossing.near, offset(crossing.span.at(-1)!, crossing.direction.x, crossing.direction.y)] : [];
  place('lamp_post', [...corners, ...[...publicDoors, ...bridgeEnds, ...junctions].map(verge)], 14);
}
