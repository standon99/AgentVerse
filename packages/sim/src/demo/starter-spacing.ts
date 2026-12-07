import type { Point } from '../core/geometry.js';
import type { World } from '../world.js';
import { distance, tiles } from './clear-village.js';
import type { StarterBuilder } from './starter-builder.js';
import { inSquare } from './starter-site.js';

type Footprint = Point & { readonly w: number; readonly h: number };
type Building = Footprint & { readonly kind: string };

export function isStarterBuilding(world: World, kind: string): boolean {
  return world.kinds.features.get(kind)?.tags.includes('building') === true || ['quarry', 'mine'].includes(kind);
}

export function picture(world: World, kind: string, footprint: Footprint): Point[] {
  const back = world.placeables.get(kind)?.siting.find(({ rule }) => rule.type === 'back_clear')?.rule;
  const rise = back?.type === 'back_clear' ? back.rows : 0;
  return tiles({ x: footprint.x, y: footprint.y - rise }, footprint.w, footprint.h + rise);
}

const intervalDistance = (a: number, size: number, b: number, otherSize: number): number =>
  Math.max(b - a - size + 1, a - b - otherSize + 1, 0);

export function buildingGap(a: Building, b: Building): Point[] {
  if (intervalDistance(a.y, a.h, b.y, b.h) > 2) return [];
  const [left, right] = a.x <= b.x ? [a, b] : [b, a];
  const lastStart = Math.max(a.y, b.y);
  const firstEnd = Math.min(a.y + a.h - 1, b.y + b.h - 1);
  const top = Math.min(lastStart, firstEnd);
  const height = Math.abs(lastStart - firstEnd) + 1;
  return tiles({ x: left.x + left.w, y: top }, Math.max(0, right.x - left.x - left.w), height);
}

export function buildingsFit(a: Building, b: Building): boolean {
  const horizontal = intervalDistance(a.x, a.w, b.x, b.w);
  const vertical = intervalDistance(a.y, a.h, b.y, b.h);
  if (a.kind === 'stone_keep' || b.kind === 'stone_keep') return Math.max(horizontal, vertical) > 5;
  return vertical > 2 || horizontal >= 4;
}

const squareFurniture = new Set(['market_stall', 'bench', 'fountain']);

export function fitsVillage(builder: StarterBuilder, proposed: Building): boolean {
  const { world, square } = builder;
  const buildings = world.features().filter((feature) => isStarterBuilding(world, feature.kind));
  if (isStarterBuilding(world, proposed.kind)) {
    if (buildings.some((other) => !buildingsFit(proposed, other))) return false;
    if (picture(world, proposed.kind, proposed).some((p) => inSquare(square, p) ||
      squareFurniture.has(world.map.featureAt(p.x, p.y)?.kind ?? ''))) return false;
  }
  if (squareFurniture.has(proposed.kind) && buildings.some((other) =>
    picture(world, other.kind, other).some(({ x, y }) =>
      x >= proposed.x && x < proposed.x + proposed.w && y >= proposed.y && y < proposed.y + proposed.h))) return false;
  const statue = world.features().find(({ kind }) => kind === 'statue');
  return statue === undefined || tiles(proposed, proposed.w, proposed.h).every((p) => !besideStatue(statue, p));
}

export function besideStatue(statue: Point, p: Point): boolean {
  return Math.max(Math.abs(p.x - statue.x), Math.abs(p.y - statue.y)) <= 1;
}

export function dressBuildingGaps(builder: StarterBuilder): void {
  const { world } = builder;
  const buildings = world.features().filter((feature) => isStarterBuilding(world, feature.kind));
  for (const [index, first] of buildings.entries()) for (const second of buildings.slice(index + 1)) {
    const gap = buildingGap(first, second);
    if (gap.length === 0 || gap.some(({ x, y }) => {
      const feature = world.map.featureAt(x, y);
      return (feature !== undefined && !isStarterBuilding(world, feature.kind)) ||
        ['road', 'dirt', 'tilled_soil', 'meadow'].includes(world.map.groundAt(x, y));
    })) continue;
    const centre = gap[Math.floor(gap.length / 2)]!;
    const options = gap.filter((p) => !buildings.some((b) => p.y === b.y + b.h && p.x >= b.x && p.x < b.x + b.w));
    const statue = world.features().find(({ kind }) => kind === 'statue');
    options.sort((a, b) => distance(a, centre) - distance(b, centre))
      .some((p) => (statue === undefined || !besideStatue(statue, p)) && builder.edit('flowers', p));
  }
}

