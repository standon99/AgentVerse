import { describe, expect, it } from 'vitest';
import { isRoadOrBridge, assessSiting, sitingView } from '../building/siting.js';
import { World } from '../world.js';
import { sketchWorld } from '../testing/sketch-world.js';
import { villageMap } from '../testing/village-map.js';
import { clearVillage, isVillageFeature, tiles } from './clear-village.js';
import { beside, key } from './starter-builder.js';
import type { Point } from '../core/geometry.js';
import { assertLayout } from './starter-layout-assertions.js';
import { defaultHomes } from './starter-homes.js';
import { extraProps } from './starter-props.js';
import { buildStarterVillage, type StarterVillageReport } from './starter-village.js';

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

function assertVillage({ world, square, placed, skipped }: StarterVillageReport, wanted: readonly string[] = defaultHomes): void {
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
  const homeKind = (id: string): boolean => world.kinds.features.get(id)?.tags.includes('home') === true;
  const buildings = world.features().filter((f) => main.some(({ id }) => id === f.kind) || homeKind(f.kind));
  for (const { id } of main.filter(({ id }) => !homeKind(id))) {
    expect(buildings.filter((f) => f.kind === id), id).toHaveLength(1);
  }
  const available = wanted.filter((id) => world.placeables.get(id));
  const repeats = [wanted[0]!, wanted.at(-1)!].filter((id) => available.includes(id));
  const expected = [...available, ...Array.from({ length: 6 - available.length }, (_, i) => repeats[i % repeats.length]!)];
  const homes = buildings.filter((f) => homeKind(f.kind));
  expect(homes.map((f) => f.kind).sort(), map).toEqual(expected.sort());
  expect(new Set(homes.map((f) => f.y)).size).toBeGreaterThanOrEqual(4);
  const separation = (a: Point, b: Point): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  for (const home of homes) {
    expect({ w: home.w, h: home.h }).toEqual(world.placeables.get(home.kind)?.footprint);
    const others = homes.filter((f) => f !== home).sort((a, b) => separation(a, home) - separation(b, home));
    expect(others.filter((f) => separation(f, home) === separation(others[0]!, home))
      .every((f) => f.kind !== home.kind), map).toBe(true);
    const close = others.filter((f) => separation(f, home) <= 36);
    expect(close.some((p, i) => close.slice(i + 1).some((q) => separation(p, q) <= 36)), map).toBe(false);
    const yard = world.features().filter((f) => yardKinds.has(f.kind) &&
      Math.max(home.x - f.x, f.x - home.x - home.w + 1, 0) +
      Math.max(home.y - f.y, f.y - home.y - home.h + 1, 0) <= 3);
    expect(yard.length, home.id + '\n' + map).toBeGreaterThanOrEqual(2);
  }
  for (const y of new Set(buildings.map((f) => f.y))) {
    assertRow(buildings.filter((f) => f.y === y && f.kind !== 'well').sort((a, b) => a.x - b.x));
  }
  const rectangle = assertSquare(world);
  assertLayout({ world, square, placed, skipped }, map);
  const exits = reachPoints(world).filter((p) => !rectangle.has(key(p)) && road(p) &&
    beside(p).some((q) => rectangle.has(key(q))));
  expect(exits.map((p) => p.x < square.x - 4 ? 'west' : p.x > square.x + 3 ? 'east' :
    p.y > square.y + 5 ? 'south' : 'north').sort(), map).toEqual(['east', 'south', 'west']);
  const outside = (p: Point): boolean => !rectangle.has(key(p)) && world.map.groundAt(p.x, p.y) === 'road';
  for (const p of reachPoints(world).filter(outside)) for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
    let length = 1;
    while (outside({ x: p.x + length * dx, y: p.y + length * dy })) length++;
    expect(length, key(p) + '\n' + map).toBeLessThanOrEqual(10);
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
  expect(world.villagers().every((v) => rectangle.has(key(v)) && road(v))).toBe(true);
  assertFields(world, placed, skipped);
  expect(skipped.every(({ reason }) => reason.length > 0)).toBe(true);
  expect(placed.filter(({ id }) => decorativeKinds.has(id)).length).toBeGreaterThanOrEqual(45);
}

const yardKinds = new Set(['bench', 'flowers', 'bush', 'tree', 'fence', 'hay_bale',
  'crop_seedling', 'crop_growing', 'crop_ripe', ...Object.values(extraProps)]);
const decorativeKinds = new Set(['bench', 'flowers', 'bush', 'tree', 'hay_bale', 'market_stall',
  'statue', 'lamp_post', 'signpost', 'cart', 'wagon', ...Object.values(extraProps)]);

const reachPoints = ({ map }: World): Point[] => tiles({ x: 0, y: 0 }, map.width, map.height);

function assertRow(row: readonly { x: number; w: number }[]): void {
  for (let i = 2; i < row.length; i++) {
    const [left, middle, right] = row.slice(i - 2, i + 1);
    expect(right!.x - middle!.x - middle!.w >= 3 || middle!.x - left!.x - left!.w >= 3).toBe(true);
  }
}

function assertSquare(world: World): Set<string> {
  const basin = world.features().find((f) => f.kind === 'fountain')!;
  const hall = world.features().find((f) => f.kind === 'town_hall')!;
  expect(basin).toBeDefined();
  expect(hall).toBeDefined();
  const paved = (x: number, y: number): boolean => world.map.groundAt(x, y) === 'road';
  let left = 0, right = 0, up = 0, down = 0;
  while (paved(basin.x - left - 1, basin.y) && paved(basin.x - left - 1, basin.y + 1)) left++;
  while (paved(basin.x + basin.w + right, basin.y) && paved(basin.x + basin.w + right, basin.y + 1)) right++;
  const pavedRow = (y: number): boolean =>
    tiles({ x: basin.x - left, y }, left + basin.w + right).every((p) => paved(p.x, p.y));
  while (pavedRow(basin.y - up - 1)) up++;
  while (pavedRow(basin.y + basin.h + down)) down++;
  expect([left, right, up, down]).toEqual([3, 3, 2, 2]);
  expect(Math.abs(hall.x + hall.w / 2 - basin.x - basin.w / 2)).toBeLessThanOrEqual(0.5);
  const rectangle = tiles({ x: basin.x - left, y: basin.y - up }, left + basin.w + right, up + basin.h + down);
  for (const p of rectangle) expect(paved(p.x, p.y) || world.map.featureAt(p.x, p.y)?.id === basin.id).toBe(true);
  return new Set(rectangle.map(key));
}

function assertFields(world: World, placed: StarterVillageReport['placed'], skipped: StarterVillageReport['skipped']): void {
  const tilled = new Set(reachPoints(world).filter((p) => world.map.groundAt(p.x, p.y) === 'tilled_soil').map(key));
  let fields = 0;
  for (const p of reachPoints(world)) {
    if (!tilled.delete(key(p))) continue;
    fields++;
    const queue = [p];
    for (const q of queue) for (const next of beside(q)) if (tilled.delete(key(next))) queue.push(next);
  }
  expect(fields).toBeGreaterThanOrEqual(3);
  if (!placed.some(({ id, tiles: plot }) => id === 'farm_plot' && plot.length === 24)) {
    expect(skipped).toContainEqual({ id: 'farm_plot', reason: 'no fertile streamside plot fits the main field, fence and gate approach' });
  }
  const pasture = placed.find(({ id }) => id === 'meadow');
  if (!pasture) {
    expect(skipped).toContainEqual({ id: 'pasture', reason: 'no dry 4 by 5 meadow with room for an enclosing fence' });
    return;
  }
  const inside = new Set(pasture.tiles.map(key));
  for (const p of pasture.tiles) {
    expect(world.map.groundAt(p.x, p.y)).toBe('meadow');
    for (const edge of beside(p).filter((q) => !inside.has(key(q)))) {
      const kind = world.map.featureAt(edge.x, edge.y)?.kind;
      expect(kind).toBe('fence');
      expect(world.kinds.features.get(kind!)?.blocksMovement).toBe(true);
    }
  }
  expect(world.animals().filter((a) => inside.has(key(a))).map((a) => a.species).sort()).toEqual(['cow', 'sheep', 'sheep']);
}
describe('starter village', () => {
  it.each([1, 2, 3, 7, 42])('clears and builds deterministically on seed %i', (seed) => {
    const input = World.generate({ seed, width: 64, height: 40, villagerCount: 8 });
    const before = input.snapshot();
    const cleared = clearVillage(input);
    assertCleared(input, cleared);
    const report = buildStarterVillage(cleared);
    assertVillage(report);
    expect(report.skipped.map(({ id }) => id)).not.toContain('dam');
    const dam = report.world.features().filter(({ kind }) => kind === 'dam');
    expect(dam.map(({ x, y }) => cleared.map.waterAt(x, y) > 0)).toEqual([
      false, ...Array<boolean>(dam.length - 2).fill(true), false,
    ]);
    expect(report.world.mode).toBe(input.mode);
    expect(buildStarterVillage(cleared).world.snapshot()).toEqual(report.world.snapshot());
    expect(input.snapshot()).toEqual(before);
  });

  it.each([1, 3])('builds a whole village again over a cleared earlier one on seed %i', (seed) => {
    const first = buildStarterVillage(clearVillage(World.generate({ seed, villagerCount: 8 })));
    const again = buildStarterVillage(clearVillage(first.world));
    assertVillage(again);
    expect(again.skipped.map(({ id }) => id)).not.toContain('fountain');
  });

  it('uses catalogue footprints for larger homes and adds optional cargo and garden props', () => {
    const input = clearVillage(World.generate({ seed: 3, width: 64, height: 40, villagerCount: 8 }));
    const definitions = [['cottage', 3, 2], ['house', 3, 2], ['courtyard_house', 4, 3]] as const;
    const homes = definitions.map(([name, w, h]) => {
      const id = 'custom:' + name;
      expect(input.registerCustomKind({ id, title: name, description: 'Stand-in home', category: 'housing',
        footprint: { w, h }, blocksMovement: true, build: { instant: true }, tags: ['home', 'building', 'built'] }).ok).toBe(true);
      return id;
    }).concat('townhouse', 'hut');
    const props = Object.fromEntries(Object.keys(extraProps).map((name) => {
      const id = 'custom:' + name;
      expect(input.registerCustomKind({ id, title: name, description: 'Stand-in decoration', category: 'decoration',
        footprint: { w: 1, h: 1 }, blocksMovement: true, build: { instant: true }, tags: ['built'] }).ok).toBe(true);
      return [name, id];
    }));
    const report = buildStarterVillage(input, homes, props);
    assertVillage(report, homes);
    for (const id of Object.values(props)) expect(report.placed.some((entry) => entry.id === id), id).toBe(true);
    expect(report.placed.filter(({ id }) => id === props.scarecrow)).toHaveLength(2);
    expect(buildStarterVillage(input, homes, props).world.snapshot()).toEqual(report.world.snapshot());
  });
  it('clears a restored fixture with open work, worked ground, animals and store stock', () => {
    const rows = Array.from({ length: 27 }, () => '.'.repeat(40));
    rows[2] = '..T...ob*...S...%..W..........'.padEnd(40, '.');
    rows[4] = '...###.G..".Y....D...........'.padEnd(40, '.');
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
