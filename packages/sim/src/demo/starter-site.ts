import type { Point } from '../core/geometry.js';
import type { World } from '../world.js';
import { distance, tiles } from './clear-village.js';

export function offset(at: Point, x: number, y: number): Point {
  return { x: at.x + x, y: at.y + y };
}

export function interior(world: World, { x, y }: Point, margin = 2): boolean {
  return x >= margin && y >= margin && x < world.map.width - margin && y < world.map.height - margin;
}

export function yardTile(world: World, point: Point): boolean {
  const { x, y } = point;
  if (!interior(world, point) || world.map.waterAt(x, y) > 0) return false;
  const feature = world.map.featureAt(x, y);
  return feature === undefined || !world.kinds.features.require(feature.kind).tags
    .some((tag) => ['built', 'site', 'spring', 'crop', 'placeholder'].includes(tag));
}

export function squareTiles(square: Point): Point[] {
  return tiles(offset(square, -4, 0), 8, 6);
}

export function inSquare(square: Point, p: Point): boolean {
  return p.x >= square.x - 4 && p.x < square.x + 4 && p.y >= square.y && p.y < square.y + 6;
}

export function findStarterSite(world: World): Point | undefined {
  const { start } = world.snapshot();
  const { width, height } = world.map;
  const hall = world.placeables.get('town_hall')!.footprint;
  const water = tiles({ x: 0, y: 0 }, width, height).filter(({ x, y }) => world.map.waterAt(x, y) > 0);
  const dry = new Set(tiles({ x: 2, y: 2 }, width - 4, height - 4).filter((p) => yardTile(world, p))
    .map(({ x, y }) => y * width + x));
  const open = (p: Point): boolean => interior(world, p) && dry.has(p.y * width + p.x);
  let best: { at: Point; score: number } | undefined;
  for (const at of tiles({ x: 8, y: 7 }, Math.max(0, width - 16), Math.max(0, height - 17))) {
    const north = offset(at, -Math.floor(hall.w / 2), -hall.h);
    const exits = [offset(at, -5, 1), offset(at, 4, 4), offset(at, -2, 6)];
    if (![...squareTiles(at), ...tiles(north, hall.w, hall.h), ...exits].every(open)) continue;
    const stream = water.reduce((nearest, p) => Math.min(nearest, distance(at, p)), 24);
    const room = tiles(offset(at, -12, -6), 25, 21).filter(open).length;
    const work = tiles(offset(at, -9, 7), 19, 9).filter(open).length;
    const relief = tiles(north, hall.w, hall.h).reduce((cost, p) =>
      cost + Math.abs(world.map.elevationAt(p.x, p.y) - world.map.elevationAt(north.x, north.y)), 0);
    const score = room * 0.32 + work * 0.18 - distance(offset(at, 0, 2), start) * 2
      - Math.abs(stream - 9) * 2 - relief;
    if (best === undefined || score > best.score) best = { at, score };
  }
  return best?.at;
}
