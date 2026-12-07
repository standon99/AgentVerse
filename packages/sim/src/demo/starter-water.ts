import { isOnDoorstep, sitingView } from '../building/siting.js';
import type { Point } from '../core/geometry.js';
import { ORTHOGONAL } from '../core/geometry.js';
import { WorldWalkability } from '../villagers/pathfinder.js';
import type { World } from '../world.js';
import { distance, tiles } from './clear-village.js';
import { beside, key, type StarterBuilder } from './starter-builder.js';
import { interior } from './starter-site.js';

const isWet = (world: World, { x, y }: Point): boolean => world.map.waterAt(x, y) > 0;
const mapTiles = ({ map }: World): Point[] => tiles({ x: 0, y: 0 }, map.width, map.height);

export interface Crossing {
  readonly near: Point;
  readonly far: Point;
  readonly direction: Point;
  readonly span: readonly Point[];
}

export function crossStream(builder: StarterBuilder): Crossing | undefined {
  const { world, square } = builder;
  let best: { crossing: Crossing; approach: Point[]; exit: Point[]; score: number } | undefined;
  for (const near of mapTiles(world)) {
    if (distance(near, square) > 22 || !builder.roadable(near)) continue;
    for (const { dx, dy } of ORTHOGONAL) {
      const step = (n: number): Point => ({ x: near.x + n * dx, y: near.y + n * dy });
      const span: Point[] = [];
      while (span.length < 6 && interior(world, step(span.length + 1)) && isWet(world, step(span.length + 1))) {
        span.push(step(span.length + 1));
      }
      if (span.length === 0 || span.length > 5 || span.some((p) => world.map.featureAt(p.x, p.y) !== undefined)) continue;
      const exit = [1, 2, 3].map((n) => step(span.length + n));
      if (!builder.canPave(exit)) continue;
      const approach = builder.connect(near, 15, new Set(exit.map(key)), true);
      if (approach === undefined) continue;
      const last = approach.at(-2);
      const turnsAtBank = last !== undefined && (last.x !== near.x - dx || last.y !== near.y - dy);
      const fromMain = near.y === square.y && dx !== 0;
      const score = distance(near, square) + approach.length + span.length +
        (dx === 0 ? 0 : 10) + (turnsAtBank ? 2 : 0) + (fromMain ? 2 : 0);
      if (best === undefined || score < best.score) {
        best = { approach, exit, score, crossing: { near, far: exit[2]!, direction: { x: dx, y: dy }, span } };
      }
    }
  }
  if (best === undefined) {
    builder.skip('bridge', 'no crossing of at most five wet tiles with dry banks and a short approach');
    return undefined;
  }
  const { approach, exit, crossing } = best;
  builder.road(approach);
  builder.road(exit);
  // The road fixes the axis. A bridge dropped onto a stream might choose the other axis.
  const request = { placeable: 'bridge', at: crossing.span[0]!, source: 'user' } as const;
  const preview = world.previewPlacement(request);
  const matches = preview.ok && preview.tiles.length === crossing.span.length &&
    preview.tiles.every((p) => crossing.span.some((point) => key(point) === key(p)));
  if (!matches || builder.place(request) !== undefined) for (const point of crossing.span) builder.edit('bridge', point);
  return crossing;
}

export function buildDam(builder: StarterBuilder, crossing: Crossing | undefined): Point | undefined {
  const { square, world } = builder;
  const { width, height } = world.map;
  const field = world.water;
  const stream = mapTiles(world).filter((p) => interior(world, p) && isWet(world, p) && field?.standing[p.y * width + p.x] === 0);
  const reference = crossing?.span[0] ?? square;
  const downstream = [...stream].sort((a, b) => distance(a, reference) - distance(b, reference))[0];
  const downstreamIndex = downstream === undefined ? -1 : downstream.y * width + downstream.x;
  const upstream = stream.filter((p) => {
    let index = field?.flowsTo[p.y * width + p.x] ?? -1;
    for (let count = 0; index >= 0 && count < width * height; count++) {
      if (index === downstreamIndex) return true;
      index = field?.flowsTo[index] ?? -1;
    }
    return false;
  });
  const bankRoads = [square];
  const visited = new Set([key(square)]);
  for (const p of bankRoads) for (const next of beside(p)) {
    const id = key(next);
    if (!visited.has(id) && builder.roads.has(id)) {
      visited.add(id);
      bankRoads.push(next);
    }
  }
  const siting = sitingView(world.map, world.kinds);
  const walk = new WorldWalkability(world.map, world.kinds);
  for (const id of ['great_dam', 'dam']) {
    const options = upstream.flatMap((at) => {
      const request = { placeable: id, at, source: 'user' } as const;
      const preview = world.previewPlacement(request);
      if (!preview.ok || !preview.tiles.every((p) => interior(world, p) &&
        !isOnDoorstep(siting, null, p.x, p.y) &&
        !beside(p).some((q) => builder.keepApproach.has(key(q))))) return [];
      const lake = Number(/lake of (\d+) tiles?/i.exec(preview.summary)?.[1] ?? 0);
      if (lake < 3 || /tree.*(?:lost|drown)/i.test(preview.summary)) return [];
      const damTiles = new Set(preview.tiles.map(key));
      const near = preview.tiles[0]!;
      const far = preview.tiles.at(-1)!;
      const dx = Math.sign(far.x - near.x);
      const dy = Math.sign(far.y - near.y);
      const banks = [{ x: near.x - dx, y: near.y - dy }, { x: far.x + dx, y: far.y + dy }];
      if (!banks.every((p) => walk.isWalkable(p.x, p.y))) return [];
      const paths = banks.map((p) => builder.connect(p, 23, damTiles, true, false, bankRoads))
        .filter((path): path is Point[] => path !== undefined).sort((a, b) => a.length - b.length);
      return paths[0] === undefined ? [] : [{ request, lake, banks, path: paths[0] }];
    });
    for (const { request, banks, path } of options.sort((a, b) => b.lake - a.lake || a.path.length - b.path.length)) {
      const trial = world.fork();
      if (!trial.place(request).accepted || [...banks, ...path].some((p) => isWet(trial, p))) continue;
      if (world.features().some((f) => tiles(f, f.w, f.h).some((p) => !isWet(world, p) && isWet(trial, p)))) continue;
      if ([...builder.roads.values()].some((p) => isWet(trial, p))) continue;
      if (world.animals().some((animal) => !isWet(world, animal) && isWet(trial, animal))) continue;
      if (builder.place(request) !== undefined) continue;
      const approach = new Map([...path, ...banks].map((p) => [key(p), p]));
      builder.ground('dirt', [...approach.values()]);
      return request.at;
    }
  }
  builder.skip('dam', 'no upstream great or stone dam preview gave a lake of at least three tiles, a dry approach and no flooding of occupied ground');
  return undefined;
}

export function decorateWater(builder: StarterBuilder, lake: Point | undefined): void {
  const { world, square } = builder;
  const wet = mapTiles(world).filter((p) => interior(world, p, 3) && isWet(world, p))
    .sort((a, b) => distance(a, lake ?? square) - distance(b, lake ?? square));
  const standing = wet.filter(({ x, y }) => world.water?.standing[y * world.map.width + x] === 1);
  const boat = [...standing, ...wet].find((at) => {
    const request = { placeable: 'rowboat', at, source: 'user' } as const;
    return world.previewPlacement(request).ok && builder.place(request) === undefined;
  });
  if (boat === undefined) builder.skip('rowboat', 'no reachable water fit the two-tile hull');
  const duck = (wet.find((p) => beside(p).some((q) => !isWet(world, q)) && world.map.featureAt(p.x, p.y) === undefined));
  if (duck === undefined) builder.skip('duck', 'no open water near a bank');
  else {
    const refusal = builder.place({ placeable: 'duck', at: duck });
    if (refusal !== undefined) builder.skip('duck', refusal);
  }
}
