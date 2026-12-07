import { describe, expect, it } from 'vitest';
import { ORTHOGONAL } from '../core/geometry.js';
import type { MapView } from '../world/map-view.js';
import { World } from '../world.js';

/** Dry ground, a bridge, or a dam (its crest is dry and its spillway is shallow enough to walk). */
function crossable(world: World, x: number, y: number): boolean {
  if (world.map.waterAt(x, y) === 0) return true;
  const f = world.map.featureAt(x, y);
  const kind = f === undefined ? undefined : world.kinds.features.get(f.kind);
  return kind?.crossesWater === true || kind?.blocksWater === true;
}

describe('water blocks walking: only bridges and dams cross it', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('seed %i: no planned step and no villager ever stands on open water', (seed) => {
    const world = World.generate({ seed, villagerCount: 12 });
    const v0 = world.villagers()[0]?.id ?? '';
    const stream = world.landmarks().find((l) => l.kind === 'stream')?.id;
    // Some building, so roads and bridges are in play.
    if (stream !== undefined) world.place({ placeable: 'road', from: v0, to: stream, source: 'director' });
    world.place({ placeable: 'hut', near: v0, source: 'director' });
    const bad: string[] = [];
    world.on((e) => {
      if (e.type === 'movementPlanned') for (const s of e.steps) if (!crossable(world, s.x, s.y)) bad.push(`planned ${s.x},${s.y}`);
    });
    for (let t = 0; t < 20 * 60_000; t += 500) {
      world.step(500);
      for (const v of world.villagers()) if (!crossable(world, v.x, v.y)) bad.push(`${v.id} at ${v.x},${v.y}`);
    }
    expect(bad).toEqual([]);
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])('seed %i: generation bridges the start to the bulk of the land', (seed) => {
    const world = World.generate({ seed, villagerCount: 6 });
    const map = world.map;
    const start = world.villagers()[0];
    if (start === undefined) throw new Error('no villagers');
    const reached = flood(map, world, start);
    // Dry land of any sizeable piece, ignoring trees and rocks (which villagers can chop and quarry).
    let land = 0;
    for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) if (crossable(world, x, y)) land++;
    expect(reached / land).toBeGreaterThan(0.85);
    for (const v of world.villagers()) expect(map.waterAt(v.x, v.y)).toBe(0);
  });
});

/** Tiles reachable on foot from a villager, through anything but water without a crossing (features ignored). */
function flood(map: MapView, world: World, from: { x: number; y: number }): number {
  const seen = new Set<number>([from.y * map.width + from.x]);
  const queue = [from];
  for (let q = 0; q < queue.length; q++) {
    const p = queue[q] as { x: number; y: number };
    for (const o of ORTHOGONAL) {
      const x = p.x + o.dx;
      const y = p.y + o.dy;
      if (!map.inBounds(x, y) || !crossable(world, x, y) || seen.has(y * map.width + x)) continue;
      seen.add(y * map.width + x);
      queue.push({ x, y });
    }
  }
  return seen.size;
}
