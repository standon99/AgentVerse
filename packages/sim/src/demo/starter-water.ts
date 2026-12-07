import type { Point } from '../core/geometry.js';
import { ORTHOGONAL } from '../core/geometry.js';
import type { World } from '../world.js';
import { distance, tiles } from './clear-village.js';
import { beside, key, type StarterBuilder } from './starter-builder.js';
import { interior, yardTile } from './starter-site.js';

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
      if (!exit.every((p) => builder.roadable(p))) continue;
      const approach = builder.connect(near, 15, new Set(exit.map(key)));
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

export function buildFarm(builder: StarterBuilder): void {
  const { world, square } = builder;
  const water = mapTiles(world).filter((p) => isWet(world, p));
  const width = 6;
  const height = 4;
  const candidates: { at: Point; ring: Point[]; gate: Point; path: Point[]; score: number }[] = [];
  for (const at of mapTiles(world)) {
    if (distance(at, square) > 23) continue;
    const outer = tiles({ x: at.x - 1, y: at.y - 1 }, width + 2, height + 2);
    if (!outer.every((p) => yardTile(world, p) && !builder.roads.has(key(p)) && builder.roadable(p))) continue;
    const plot = tiles(at, width, height);
    if (!plot.every(({ x, y }) => world.kinds.ground.get(world.map.groundAt(x, y))?.fertile)) continue;
    const elevations = plot.map(({ x, y }) => world.map.elevationAt(x, y));
    const relief = Math.max(...elevations) - Math.min(...elevations);
    const centre = { x: at.x + 2, y: at.y + 1 };
    const wetDistance = water.reduce((best, p) => Math.min(best, distance(centre, p)), 20);
    const ring = outer.filter(({ x, y }) => x === at.x - 1 || x === at.x + width || y === at.y - 1 || y === at.y + height);
    const reserved = new Set(outer.map(key));
    for (const { x, y, dx, dy } of [
      { x: at.x + 2, y: at.y - 1, dx: 0, dy: -1 }, { x: at.x + 2, y: at.y + height, dx: 0, dy: 1 },
      { x: at.x - 1, y: at.y + 1, dx: -1, dy: 0 }, { x: at.x + width, y: at.y + 1, dx: 1, dy: 0 },
    ]) {
      const path = builder.connect({ x: x + dx, y: y + dy }, 7, reserved);
      if (path === undefined) continue;
      const score = relief * 3 + wetDistance * 1.6 + distance(centre, square) * 0.25 + path.length;
      candidates.push({ at, ring, gate: { x, y }, path, score });
    }
  }
  let reason = 'no open fertile 6 by 4 field with room for a fence and a short approach';
  for (const { at, ring, gate, path } of candidates.sort((a, b) => a.score - b.score)) {
    builder.clear([...tiles(at, width, height), ...ring]);
    const refused = builder.place({ placeable: 'farm_plot', at, size: { w: width, h: height } });
    if (refused !== undefined) {
      reason = refused;
      continue;
    }
    builder.road(path);
    for (const point of ring) builder.edit(key(point) === key(gate) ? 'gate' : 'fence', point);
    const stages = ['crop_seedling', 'crop_growing', 'crop_ripe', 'crop_growing'] as const;
    for (const point of tiles(at, width, height)) builder.edit(stages[point.y - at.y]!, point);
    const verge = tiles({ x: gate.x - 3, y: gate.y - 3 }, 7, 7).sort((a, b) => distance(a, gate) - distance(b, gate))
      .filter((p) => !ring.some((fence) => key(p) === key(fence)) && !plotContains(p, at, width, height));
    const first = builder.stand('hay_bale', verge);
    builder.stand('hay_bale', verge.filter((point) => first === undefined || key(point) !== key(first)));
    const farmRoad = [...builder.roads.values()].filter((p) => distance(p, gate) <= 8);
    builder.stand('wagon', verge.concat(farmRoad.flatMap(beside)));
    return;
  }
  for (const id of ['farm_plot', 'fence', 'gate', 'hay_bale', 'wagon']) builder.skip(id, reason);
}

function plotContains(p: Point, at: Point, w: number, h: number): boolean {
  return p.x >= at.x && p.x < at.x + w && p.y >= at.y && p.y < at.y + h;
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
  for (const id of ['great_dam', 'dam']) {
    const options = upstream.flatMap((at) => {
      const request = { placeable: id, at, source: 'user' } as const;
      const preview = world.previewPlacement(request);
      if (!preview.ok || !preview.tiles.every((p) => interior(world, p))) return [];
      const lake = Number(/lake of (\d+) tiles?/i.exec(preview.summary)?.[1] ?? 0);
      if (lake < 3 || /tree.*(?:lost|drown)/i.test(preview.summary)) return [];
      const damTiles = new Set(preview.tiles.map(key));
      const ends = [preview.tiles[0]!, preview.tiles.at(-1)!];
      const paths = ends.flatMap(beside).map((p) => builder.connect(p, 23, damTiles))
        .filter((path): path is Point[] => path !== undefined).sort((a, b) => a.length - b.length);
      return paths[0] === undefined ? [] : [{ request, lake, path: paths[0] }];
    });
    for (const { request, path } of options.sort((a, b) => b.lake - a.lake || a.path.length - b.path.length)) {
      const trial = world.fork();
      if (!trial.place(request).accepted || path.some((p) => isWet(trial, p))) continue;
      if (world.features().some((f) => tiles(f, f.w, f.h).some((p) => !isWet(world, p) && isWet(trial, p)))) continue;
      if (world.animals().some((animal) => !isWet(world, animal) && isWet(trial, animal))) continue;
      if (builder.place(request) !== undefined) continue;
      builder.road(path);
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