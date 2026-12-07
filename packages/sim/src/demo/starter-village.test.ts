import { describe, expect, it } from 'vitest';
import { isRoadOrBridge, assessSiting, sitingView } from '../building/siting.js';
import { World } from '../world.js';
import { sketchWorld } from '../testing/sketch-world.js';
import { villageMap } from '../testing/village-map.js';
import { clearVillage, distance, isVillageFeature, tiles } from './clear-village.js';
import { beside, key } from './starter-builder.js';
import { buildStarterVillage, type StarterVillageReport } from './starter-village.js';

const DAM_REASON = 'no upstream great or stone dam preview gave a lake of at least three tiles, a dry approach and no flooding of occupied ground';

function assertCleared(input: World, cleared: World): void {
  expect(cleared.mode).toBe(input.mode);
  expect(cleared.features()).toEqual(input.features().filter((f) => !isVillageFeature(input, f.kind)));
  expect(cleared.snapshot().elevation).toEqual(input.snapshot().elevation);
  expect(cleared.snapshot().userTiles).toEqual([]);
  const { ground } = cleared.snapshot();
  expect(ground.palette).not.toContain('road');
  expect(ground.palette).not.toContain('tilled_soil');
  expect(cleared.water).toEqual(cleared.previewWater([]));
  expect(cleared.resources()).toEqual(input.resources());
  expect(cleared.villagers().map(({ id }) => id)).toEqual(input.villagers().map(({ id }) => id));
  expect(cleared.animals().map(({ id }) => id)).toEqual(input.animals().map(({ id }) => id));
}

function assertVillage({ world, square, placed }: StarterVillageReport): void {
  if (square === null) throw new Error('No square was built');
  const map = villageMap(world).map;
  const road = (p: { x: number; y: number }): boolean => isRoadOrBridge(world.map, p.x, p.y);
  const reach = new Set([key(square)]);
  const queue = [square];
  for (const point of queue) for (const next of beside(point).filter(road)) {
    if (!reach.has(key(next))) {
      reach.add(key(next));
      queue.push(next);
    }
  }
  const view = sitingView(world.map, world.kinds);
  const catalogue = world.placeables.all();
  const main = catalogue.filter((def) => 'feature' in def.becomes &&
    (def.category === 'housing' || world.kinds.features.get(def.becomes.feature)?.tags
      .some((tag) => ['shelter', 'quarry', 'water_point'].includes(tag))));
  expect(main.map(({ id }) => id)).toEqual([
    'hut', 'storehouse', 'town_hall', 'quarry', 'mine', 'well', 'shop', 'tavern', 'townhouse', 'workshop', 'watchtower', 'stone_keep',
  ]);
  const buildings = world.features().filter((f) => main.some(({ id }) => id === f.kind));
  for (const { id } of main) {
    expect(buildings.filter((f) => f.kind === id), id).toHaveLength(id === 'hut' ? 4 : 1);
  }
  const doors = new Set<string>();
  for (const f of buildings) {
    if (f.kind === 'well') continue;
    const front = tiles({ x: f.x, y: f.y + f.h }, f.w);
    expect(reach.has(key(front[Math.floor(f.w / 2)]!)), `${f.kind}\n${map}`).toBe(true);
    for (const p of front) doors.add(key(p));
    const requirements = world.placeables.get(f.kind)!.siting.filter(({ rule }) =>
      ['front_clear', 'back_clear', 'not_hidden', 'off_doorstep', 'doorstep_free'].includes(rule.type));
    const siting = assessSiting(view, requirements, f);
    expect([...siting.broken, ...siting.unmet], `${f.kind}\n${map}`).toEqual([]);
  }
  for (const f of world.features().filter(({ kind }) => isVillageFeature(world, kind))) {
    for (const p of tiles(f, f.w, f.h)) {
      expect(p.x >= 2 && p.y >= 2 && p.x < world.map.width - 2 && p.y < world.map.height - 2, f.kind).toBe(true);
      if (['bridge', 'dam', 'rowboat'].includes(f.kind)) continue;
      expect(world.map.waterAt(p.x, p.y), f.kind).toBe(0);
      if (buildings.some(({ id }) => id === f.id)) expect(world.map.groundAt(p.x, p.y)).not.toBe('road');
    }
  }
  for (const { x, y } of tiles({ x: 0, y: 0 }, world.map.width, world.map.height)) {
    const point = { x, y };
    if (!road(point)) continue;
    expect(reach.has(key(point)), `${key(point)}\n${map}`).toBe(true);
    const neighbours = beside(point).filter(road);
    expect(neighbours.length, map).toBeGreaterThanOrEqual(1);
    if (neighbours.length !== 1) continue;
    let previous = point;
    let next = neighbours[0]!;
    let length = 1;
    while (length < 3 && beside(next).filter(road).length === 2) {
      const later = beside(next).filter(road).find((tile) => key(tile) !== key(previous))!;
      previous = next;
      next = later;
      length++;
    }
    const destination = [point, ...beside(point)].some((p) =>
      doors.has(key(p)) || ['dam', 'mine', 'gate', 'signpost'].includes(world.map.featureAt(p.x, p.y)?.kind ?? ''));
    expect(length >= 3 || destination, `stub at ${key(point)}\n${map}`).toBe(true);
  }
  expect(world.sites()).toHaveLength(0);
  expect(world.villagers().every((v) => distance(v, square) <= 4)).toBe(true);
  expect(placed.filter(({ id }) => id === 'farm_plot')[0]?.tiles).toHaveLength(24);
}

describe('starter village', () => {
  it.each([1, 2, 3, 7, 42])('clears and builds deterministically on seed %i', (seed) => {
    const input = World.generate({ seed, villagerCount: 8 });
    const before = input.snapshot();
    const cleared = clearVillage(input);
    assertCleared(input, cleared);
    const report = buildStarterVillage(cleared);
    assertVillage(report);
    expect(report.skipped).toEqual(seed === 7 || seed === 42 ? [{ id: 'dam', reason: DAM_REASON }] : []);
    expect(report.world.mode).toBe(input.mode);
    expect(buildStarterVillage(cleared).world.snapshot()).toEqual(report.world.snapshot());
    expect(input.snapshot()).toEqual(before);
  });

  it('clears a restored fixture with open work, worked ground, animals and store stock', () => {
    const rows = Array.from({ length: 27 }, () => '.'.repeat(36));
    rows[2] = '..T...ob*...S...%..W..........'.padEnd(36, '.');
    rows[4] = '...###.G..".Y....D...........'.padEnd(36, '.');
    const fixture = sketchWorld({ rows, villagers: { mia: [7, 4] } });
    expect(fixture.place({ placeable: 'storehouse', at: { x: 8, y: 6 }, source: 'user' }).accepted).toBe(true);
    expect(fixture.place({ placeable: 'chicken', at: { x: 5, y: 6 }, source: 'user' }).accepted).toBe(true);
    expect(fixture.applyUserEdit({ type: 'setGround', x: 13, y: 9, ground: 'sand' }).ok).toBe(true);
    fixture.setMode('survival');
    expect(fixture.place({ placeable: 'hut', at: { x: 14, y: 6 }, source: 'user' }).accepted).toBe(true);
    const store = fixture.storehouses()[0]!;
    const snapshot = { ...fixture.snapshot(), stock: { [store.id]: { wood: 8, stone: 3 } } };
    const restored = World.restore(JSON.parse(JSON.stringify(snapshot)));
    const cleared = clearVillage(restored);
    assertCleared(restored, cleared);
    expect(cleared.map.groundAt(13, 9)).toBe('grass');
    expect(cleared.map.waterAt(cleared.villagers()[0]!.x, cleared.villagers()[0]!.y)).toBe(0);
    const report = buildStarterVillage(cleared);
    expect(report.world.mode).toBe('survival');
    expect(report.world.resources()).toEqual(restored.resources());
    expect(report.world.sites()).toHaveLength(0);
    assertVillage(report);
    expect(buildStarterVillage(cleared).world.snapshot()).toEqual(report.world.snapshot());
  });
});
