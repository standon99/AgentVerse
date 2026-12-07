import type { Point } from '../core/geometry.js';
import type { World } from '../world.js';
import { distance, tiles } from './clear-village.js';

export interface StarterSite {
  readonly square: Point;
  readonly direction: number;
  readonly homes: number;
  readonly workingRow: number;
  readonly compactSpan?: readonly [number, number];
}

export interface StreetBuilding {
  readonly id: string;
  readonly offset: number;
  readonly row: number;
}

export function streetBuildings(site: StarterSite): StreetBuilding[] {
  return [
    { id: 'town_hall', offset: -2, row: 0 },
    { id: 'tavern', offset: 3, row: 0 },
    { id: 'shop', offset: 7, row: 0 },
    { id: 'townhouse', offset: -5, row: 0 },
    ...Array.from({ length: site.homes }, (_, index) => ({ id: 'hut', offset: -8 - index * 3, row: 0 })),
    ...[['storehouse', 0], ['workshop', 4], ['quarry', 8], ['mine', 11]].map(([id, offset]) => ({
      id: String(id), offset: Number(offset) + (site.workingRow === 0 ? 11 : 2), row: site.workingRow,
    })),
  ];
}

export function local(site: StarterSite, x: number, y: number, width = 1): Point {
  return { x: site.square.x + site.direction * x - (site.direction < 0 ? width - 1 : 0), y: site.square.y + y };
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

export function streetTiles(site: StarterSite): Point[] {
  const [first, last] = site.compactSpan ?? [-8 - (site.homes - 1) * 3, site.workingRow === 0 ? 23 : 9];
  const square = tiles({ x: site.square.x - 2, y: site.square.y + 1 }, 5, 3)
    .filter(({ x, y }) => !(x === site.square.x && y === site.square.y + 2));
  const main = Array.from({ length: last - first + 1 }, (_, index) => local(site, first + index, 0));
  if (site.workingRow === 0) return [...main, ...square];
  const lane = Array.from({ length: site.workingRow - 4 }, (_, index) => local(site, 1, index + 4));
  const work = Array.from({ length: 14 }, (_, index) => local(site, index + 1, site.workingRow));
  return [...main, ...square, ...lane, ...work];
}

export function findStarterSite(world: World): StarterSite | undefined {
  const start = world.snapshot().start;
  const { width, height } = world.map;
  const water = tiles({ x: 0, y: 0 }, width, height).filter(({ x, y }) => world.map.waterAt(x, y) > 0);
  const wantedHomes = Math.min(6, Math.max(4, Math.ceil(world.villagers().length / 2)));
  const open = new Set(tiles({ x: 2, y: 2 }, Math.max(0, width - 4), Math.max(0, height - 4))
    .filter((point) => yardTile(world, point)).map((p) => p.y * width + p.x));
  const isOpen = (point: Point): boolean => interior(world, point) && open.has(point.y * width + point.x);
  let best: { site: StarterSite; score: number } | undefined;
  let compact: { site: StarterSite; score: number } | undefined;
  for (let y = 6; y < height - 6; y++) for (let x = 6; x < width - 6; x++) {
    const square = { x, y };
    if (!tiles({ x: x - 2, y }, 5, 4).every(isOpen)) continue;
    const stream = water.reduce((nearest, point) => Math.min(nearest, distance(square, point)), 24);
    let left = -2;
    let right = 2;
    while (left > -24 && isOpen({ x: x + left - 1, y })) left--;
    while (right < 24 && isOpen({ x: x + right + 1, y })) right++;
    if (tiles({ x: x - 2, y: y - 3 }, 4, 3).every(isOpen)) {
      const score = right - left - distance(square, start) - Math.abs(stream - 5) * 0.5;
      if (compact === undefined || score > compact.score) {
        compact = { site: { square, direction: 1, homes: wantedHomes, workingRow: 0, compactSpan: [left, right] }, score };
      }
    }
    for (const direction of [1, -1]) for (const workingRow of [0, 9, 10, 12]) {
      const site = { square, direction, homes: wantedHomes, workingRow };
      const street = streetTiles(site);
      if (!street.every(isOpen)) continue;
      let score = -1.3 * distance(square, start) - Math.abs(stream - 7) * 1.6 - (workingRow === 0 ? 0 : 7);
      for (const { id, offset, row } of streetBuildings(site)) {
        const { w, h } = world.placeables.get(id)!.footprint;
        const plot = tiles(local(site, offset, row - h, w), w, h);
        if (!plot.every(isOpen)) {
          score -= 100;
          continue;
        }
        const levels = plot.map((p) => world.map.elevationAt(p.x, p.y));
        score -= Math.max(...levels) - Math.min(...levels);
      }
      for (let index = 1; index < street.length; index++) {
        const a = street[index - 1]!;
        const b = street[index]!;
        if (distance(a, b) === 1) score -= 0.4 * Math.abs(world.map.elevationAt(a.x, a.y) - world.map.elevationAt(b.x, b.y));
      }
      score += tiles({ x: x - 4, y: y + 4 }, 9, 4).filter(isOpen).length * 0.55;
      if (best === undefined || score > best.score) best = { site, score };
    }
  }
  return best?.site ?? compact?.site;
}