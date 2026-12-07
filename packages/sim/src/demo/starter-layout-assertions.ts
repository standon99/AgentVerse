import { expect } from 'vitest';
import type { Point } from '../core/geometry.js';
import { isRoadOrBridge } from '../building/siting.js';
import { distance, tiles } from './clear-village.js';
import { beside, key } from './starter-builder.js';
import { inSquare, squareTiles } from './starter-site.js';
import type { StarterVillageReport } from './starter-village.js';

export function assertLayout({ world, square }: StarterVillageReport, map: string): void {
  if (square === null) throw new Error('No square was built');
  const features = world.features();
  const trades = ['storehouse', 'workshop', 'quarry', 'mine'];
  const buildings = features.filter(({ kind }) =>
    world.kinds.features.get(kind)?.tags.includes('building') || trades.includes(kind));
  const protectedTiles = new Set([...squareTiles(square), ...features
    .filter(({ kind }) => ['fountain', 'market_stall', 'bench'].includes(kind))
    .flatMap((f) => tiles(f, f.w, f.h))].map(key));

  for (const [index, a] of buildings.entries()) {
    const back = world.placeables.get(a.kind)?.siting.find(({ rule }) => rule.type === 'back_clear')?.rule;
    const rise = back?.type === 'back_clear' ? back.rows : 0;
    if (trades.includes(a.kind)) expect(a.y - rise, a.kind).toBeGreaterThanOrEqual(square.y + 8);
    const ownTiles = new Set(tiles(a, a.w, a.h).map(key));
    for (const p of tiles({ x: a.x, y: a.y - rise }, a.w, a.h + rise)) {
      const isOwnStall = a.kind === 'market_stall' && ownTiles.has(key(p)) && !inSquare(square, p);
      expect(isOwnStall || !protectedTiles.has(key(p)), a.kind + '\n' + map).toBe(true);
    }
    for (const b of buildings.slice(index + 1)) {
      const description = `${a.kind} at ${key(a)} and ${b.kind} at ${key(b)}\n${map}`;
      const [left, right] = a.x <= b.x ? [a, b] : [b, a];
      const gap = right.x - left.x - left.w;
      const laterTop = Math.max(a.y, b.y);
      const earlierBottom = Math.min(a.y + a.h - 1, b.y + b.h - 1);
      const rowDistance = laterTop - earlierBottom;
      if (a.kind === 'stone_keep' || b.kind === 'stone_keep') {
        expect(Math.max(gap + 1, rowDistance), description).toBeGreaterThan(5);
      }
      if (rowDistance > 2) continue;
      expect(gap, description).toBeGreaterThanOrEqual(3);
      const corridor = tiles({ x: left.x + left.w, y: Math.min(laterTop, earlierBottom) },
        gap, Math.abs(rowDistance) + 1);
      expect(corridor.some(({ x, y }) => {
        const feature = world.map.featureAt(x, y);
        return (feature !== undefined && !buildings.includes(feature)) ||
          ['road', 'dirt', 'meadow', 'tilled_soil'].includes(world.map.groundAt(x, y));
      }), description).toBe(true);
    }
  }

  const statue = features.find(({ kind }) => kind === 'statue');
  expect(statue, map).toBeDefined();
  if (statue) for (const { x, y } of tiles({ x: statue.x - 1, y: statue.y - 1 }, 3, 3)) {
    if (x === statue.x && y === statue.y) continue;
    expect(world.map.featureAt(x, y), map).toBeUndefined();
    expect([...world.animals(), ...world.villagers()].some((actor) => actor.x === x && actor.y === y), map).toBe(false);
  }
  const neighbours = (p: Point): Point[] => beside(p).filter((q) => isRoadOrBridge(world.map, q.x, q.y));
  for (const [kind, cap] of [['signpost', 8], ['lamp_post', 14]] as const) {
    const posts = features.filter((f) => f.kind === kind);
    expect(posts.length).toBeLessThanOrEqual(cap);
    for (const [index, post] of posts.entries()) {
      expect(posts.slice(index + 1).every((other) => distance(post, other) > 4), map).toBe(true);
      if (kind === 'lamp_post' && inSquare(square, post)) {
        expect([square.x - 4, square.x + 3]).toContain(post.x);
        expect([square.y, square.y + 5]).toContain(post.y);
      }
      if (kind === 'signpost') expect(neighbours(post).some((p) => !inSquare(square, p) &&
        (neighbours(p).length === 1 || neighbours(p).length >= 3)), map).toBe(true);
    }
  }
}

