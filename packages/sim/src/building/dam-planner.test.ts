import { describe, expect, it } from 'vitest';
import { runUntil, sketchWorld, type SketchOptions } from '../testing/sketch-world.js';
import { World } from '../world.js';
import { Pathfinder, WorldWalkability } from '../villagers/pathfinder.js';
import { OFF_MAP } from '../water/water-system.js';
import { DAM_BUILT, DAM_NO_LAKE, DAM_NO_WATER, DAM_NOT_STRAIGHT } from './dam-planner.js';

/** A valley with banks above a stone dam's crest. The stream runs south down column 5. */
function valley(tweaks: { readonly tree?: boolean; readonly notch?: boolean } = {}): SketchOptions {
  const rows = Array.from({ length: 10 }, () => '...........');
  const spring = rows[1]?.split('') ?? [];
  spring[5] = 'S';
  rows[1] = spring.join('');
  if (tweaks.tree === true) {
    const tree = rows[2]?.split('') ?? [];
    tree[6] = 'T';
    rows[2] = tree.join('');
  }
  const elevation = [
    '99999999999',
    '99999899999',
    '99982228999',
    '99982228999',
    '99982228999',
    '99963236999',
    '99999299999',
    '99999199999',
    '99999199999',
    '99999199999',
  ];
  if (tweaks.notch === true) elevation[3] = '44444228999';
  return { mode: 'creative', rows, elevation, villagers: { mia: [9, 1] } };
}

function lakeCount(summary: string): number {
  const found = /lake of (\d+)/.exec(summary);
  return found === null ? -1 : Number(found[1]);
}

function standingNow(world: World): number {
  const standing = world.water?.standing;
  if (standing === undefined) return 0;
  let n = 0;
  for (const flag of standing) if (flag === 1) n++;
  return n;
}

describe('planning a dam', () => {
  it('uses just the wet tile and its two immediate banks, even when dragged further', () => {
    const world = sketchWorld(valley());
    const preview = world.previewPlacement({ placeable: 'dam', from: { x: 1, y: 5 }, to: { x: 9, y: 5 }, source: 'user' });
    if (!preview.ok) throw new Error(preview.reason);
    expect(preview.tiles).toEqual([{ x: 4, y: 5 }, { x: 5, y: 5 }, { x: 6, y: 5 }]);
    expect(preview.tileKinds.every((kind) => kind === 'dam')).toBe(true);
    expect(preview.summary).toContain('Stone dam, 3 tiles.');
    expect(preview.cost).toEqual({ stone: 6, wood: 3 });
    const placed = world.place({ placeable: 'dam', at: { x: 5, y: 5 }, source: 'user' });
    expect(placed).toMatchObject({ accepted: true, siteIds: [], cost: {} });
    const dams = world.features().filter((f) => f.kind === 'dam');
    expect(dams).toHaveLength(3);
    const spillway = dams.find((f) => f.dam?.spillway === true);
    expect(spillway).toMatchObject({ x: 5, y: 5, dam: { axis: 'row', spillway: true, holding: true } });
    expect(dams.filter((f) => f.dam?.spillway === true)).toHaveLength(1);
    expect(world.map.waterAt(5, 5)).toBe(1);
    expect(world.water?.standing[5 + 5 * world.map.width]).toBe(0);
  });

  it('reports a low valley outlet and refuses dry, crooked, and obstructed lines', () => {
    const flatRows = Array.from({ length: 28 }, () => '.'.repeat(10));
    const spring = flatRows[14]?.split('') ?? [];
    spring[1] = 'S';
    flatRows[14] = spring.join('');
    const elevation = Array.from({ length: 28 }, () => '4444434444');
    elevation[14] = '9333333330';
    const flat = sketchWorld({ rows: flatRows, elevation, villagers: { mia: [1, 1] } });
    expect(flat.previewPlacement({ placeable: 'dam', at: { x: 5, y: 14 }, source: 'user' })).toMatchObject({ ok: true, advice: [expect.stringContaining('before it reached the spillway')] });

    const world = sketchWorld(valley());
    expect(world.previewPlacement({ placeable: 'dam', from: { x: 0, y: 0 }, to: { x: 4, y: 0 }, source: 'user' })).toMatchObject({ ok: false, reason: DAM_NO_WATER });
    expect(world.previewPlacement({ placeable: 'dam', at: { x: 0, y: 0 }, source: 'user' }).ok === false && world.previewPlacement({ placeable: 'dam', at: { x: 0, y: 0 }, source: 'user' })).toMatchObject({ ok: false, reason: 'There is no water at 0,0 for a dam to cross.' });
    expect(world.previewPlacement({ placeable: 'dam', from: { x: 0, y: 0 }, to: { x: 2, y: 2 }, source: 'user' })).toMatchObject({ ok: false, reason: DAM_NOT_STRAIGHT });

    world.applyUserEdit({ type: 'placeFeature', x: 4, y: 5, kind: 'wall' });
    const through = world.previewPlacement({ placeable: 'dam', at: { x: 5, y: 5 }, source: 'user' });
    expect(through.ok).toBe(false);
    if (!through.ok) expect(through.reason.startsWith(DAM_BUILT)).toBe(true);
  });

  it('the survival preview counts the lake and the trees, and the world then does that', () => {
    const world = sketchWorld({ ...valley({ tree: true }), mode: 'survival' });
    const beforeStanding = standingNow(world);
    const preview = world.previewPlacement({ placeable: 'dam', from: { x: 4, y: 5 }, to: { x: 6, y: 5 }, source: 'user' });
    if (!preview.ok) throw new Error(preview.reason);
    expect(preview.summary).toContain('1 tree would be lost.');
    expect(preview.advice).toEqual([]);
    expect(preview.summary).toContain('The water leaves over the spillway.');
    const placed = world.place({ placeable: 'dam', from: { x: 4, y: 5 }, to: { x: 6, y: 5 }, source: 'user' });
    expect(placed.accepted).toBe(true);
    expect(world.map.featureAt(6, 2)?.kind).toBe('tree');
    expect(standingNow(world)).toBe(beforeStanding);
    world.completeConstructionNow();
    expect(world.map.featureAt(6, 2)?.kind).toBeUndefined();
    expect(standingNow(world) - beforeStanding).toBe(lakeCount(preview.summary));
    expect(lakeCount(preview.summary)).toBeGreaterThan(0);
  });

  it('refuses a dam that would drown a building, for the user as well as the director', () => {
    // A shelf above the bed stays dry under a stream, and goes under a great dam's lake.
    const rows = Array.from({ length: 10 }, () => '...........');
    const shelf = rows.map((row) => row);
    const sourceRow = shelf[1]?.split('') ?? [];
    sourceRow[5] = 'S';
    shelf[1] = sourceRow.join('');
    const elevation = [
      '99999999999',
      '99999899999',
      '99844244899',
      '99844244899',
      '99844244899',
      '99844244899',
      '99999299999',
      '99999199999',
      '99999199999',
      '99999199999',
    ];
    const world = sketchWorld({ rows: shelf, elevation, villagers: { mia: [9, 1] } });
    const hut = world.place({ placeable: 'hut', at: { x: 3, y: 2 }, source: 'user' });
    expect(hut.accepted, JSON.stringify(hut)).toBe(true);
    world.completeConstructionNow();
    for (const source of ['user', 'director'] as const) {
      const reply = world.previewPlacement({ placeable: 'great_dam', at: { x: 5, y: 5 }, source });
      expect(reply.ok, JSON.stringify(reply)).toBe(false);
      if (!reply.ok) expect(reply.reason).toContain('drown');
    }
  });

  it('lets the user, and only the user, drown ground the user shaped', () => {
    const world = sketchWorld(valley());
    expect(world.applyUserEdit({ type: 'setGround', x: 4, y: 3, ground: 'meadow' }).ok).toBe(true);
    const director = world.previewPlacement({ placeable: 'dam', at: { x: 5, y: 5 }, source: 'director' });
    expect(director.ok, JSON.stringify(director)).toBe(false);
    if (!director.ok) expect(director.reason).toContain('which the user shaped');
    const user = world.place({ placeable: 'dam', at: { x: 5, y: 5 }, source: 'user' });
    expect(user.accepted, JSON.stringify(user)).toBe(true);
  });

  it('refuses a dam that would drown a protected zone, whoever asks', () => {
    const world = sketchWorld(valley());
    world.applyUserEdit({ type: 'protectZone', id: 'mill', label: 'mill race', rect: { x0: 4, y0: 3, x1: 4, y1: 3 } });
    for (const source of ['user', 'director'] as const) {
      const reply = world.place({ placeable: 'dam', at: { x: 5, y: 5 }, source });
      expect(reply.accepted, JSON.stringify(reply)).toBe(false);
      if (!reply.accepted) expect(reply.reason).toContain('mill race');
    }
  });

  it('allows a dam whose water leaves the valley somewhere else, and says where', () => {
    const world = sketchWorld(valley({ notch: true }));
    const preview = world.previewPlacement({ placeable: 'great_dam', at: { x: 5, y: 5 }, source: 'user' });
    if (!preview.ok) throw new Error(preview.reason);
    expect(preview.advice.join(' ')).toMatch(/The water would leave the valley at \d+,\d+ before it reached the spillway/);
    expect(world.place({ placeable: 'great_dam', at: { x: 5, y: 5 }, source: 'user' }).accepted).toBe(true);
  });
});

describe('a dam under construction holds nothing until the last tile', () => {
  it('in survival the sites do not move the water, and the last one raises the lake', () => {
    const world = sketchWorld({ ...valley(), mode: 'survival' });
    const snap = world.snapshot();
    const stocked = World.restore(JSON.parse(JSON.stringify({ ...snap, villagers: snap.villagers.map((v) => ({ ...v, inventory: { wood: 8, stone: 12 } })) })));
    const depths = Array.from({ length: stocked.map.width * stocked.map.height }, (_, i) => stocked.map.waterAt(i % stocked.map.width, Math.floor(i / stocked.map.width)));
    expect(stocked.place({ placeable: 'dam', at: { x: 5, y: 5 }, source: 'user' }).accepted).toBe(true);
    const sites = stocked.sites().filter((s) => s.site?.partOf === 'dam');
    expect(sites.length).toBeGreaterThan(1);
    expect(depths.every((d, i) => d === stocked.map.waterAt(i % stocked.map.width, Math.floor(i / stocked.map.width)))).toBe(true);
    const same = (): boolean => depths.every((d, i) => d === stocked.map.waterAt(i % stocked.map.width, Math.floor(i / stocked.map.width)));
    for (let left = sites.length; left > 0; left--) {
      const site = stocked.sites().find((s) => s.site?.partOf === 'dam');
      if (site === undefined) throw new Error('a dam site disappeared early');
      for (let visit = 0; visit < 4 && stocked.map.featureAt(site.x, site.y)?.kind !== 'dam'; visit++) {
        const reply = stocked.submitIntent({ villagerId: 'mia', actionId: 'construct', target: { type: 'feature', featureId: site.id }, source: 'user' });
        expect(reply, JSON.stringify(reply)).toMatchObject({ accepted: true });
        runUntil(stocked, () => stocked.villager('mia')?.task === null, 60_000);
      }
      expect(stocked.map.featureAt(site.x, site.y)?.kind).toBe('dam');
      if (left > 1) expect(same(), `water moved with ${left - 1} sites still open`).toBe(true);
    }
    expect(same()).toBe(false);
    expect(stocked.water?.standing[4 + 3 * stocked.map.width]).toBe(1);
  });
});

describe('an old one-tile dam', () => {
  it('loads as a stone dam of height 2 whose own tile is the spillway', () => {
    const world = sketchWorld(valley());
    world.applyUserEdit({ type: 'placeFeature', x: 5, y: 5, kind: 'dam' });
    const saved = JSON.parse(JSON.stringify(world.snapshot())) as { features: { kind: string; dam?: unknown }[] };
    for (const feature of saved.features) if (feature.kind === 'dam') delete feature.dam;
    const loaded = World.restore(saved as never);
    const dam = loaded.features().find((f) => f.kind === 'dam');
    const bed = 2;
    expect(dam?.dam).toEqual({ group: dam?.id, crest: bed + 2, spillway: true, axis: 'row', holding: true });
    expect(loaded.map.waterAt(5, 5)).toBeGreaterThan(0);
  });

  it('joins a row of old one-tile dams into one dam with a single spillway', () => {
    const world = sketchWorld(valley());
    world.setMode('creative');
    for (const x of [4, 5, 6]) world.applyUserEdit({ type: 'placeFeature', x, y: 5, kind: 'dam' });
    const saved = JSON.parse(JSON.stringify(world.snapshot())) as { features: { kind: string; dam?: unknown }[] };
    for (const feature of saved.features) if (feature.kind === 'dam') delete feature.dam;
    const loaded = World.restore(saved as never);
    const dams = loaded.features().filter((f) => f.kind === 'dam').sort((a, b) => a.x - b.x);
    expect(dams.map((f) => f.x)).toEqual([4, 5, 6]);
    expect(new Set(dams.map((f) => f.dam?.group)).size).toBe(1);
    expect(dams.every((f) => f.dam?.axis === 'row' && f.dam.holding)).toBe(true);
    expect(dams.filter((f) => f.dam?.spillway)).toHaveLength(1);
    // The old wall clears the ground of every tile, with the spillway over the lowest one.
    const lowest = Math.min(...dams.map((f) => loaded.map.elevationAt(f.x, f.y)));
    const highest = Math.max(...dams.map((f) => loaded.map.elevationAt(f.x, f.y)));
    expect(dams.every((f) => f.dam?.crest === highest + 2)).toBe(true);
    expect(loaded.map.elevationAt(dams.find((f) => f.dam?.spillway)!.x, 5)).toBe(lowest);
  });

  it('joins a dam put down by hand to the one-tile dam beside it, and leaves a planned dam alone', () => {
    const world = sketchWorld(valley());
    world.setMode('creative');
    world.applyUserEdit({ type: 'placeFeature', x: 5, y: 5, kind: 'dam' });
    world.applyUserEdit({ type: 'placeFeature', x: 5, y: 6, kind: 'dam' });
    const column = world.features().filter((f) => f.kind === 'dam');
    expect(new Set(column.map((f) => f.dam?.group)).size).toBe(1);
    expect(column.every((f) => f.dam?.axis === 'column')).toBe(true);
    expect(column.filter((f) => f.dam?.spillway)).toHaveLength(1);
  });
});

it('uses the highest crest the valley can hold and reports its height', () => {
  const options = valley();
  const elevation = [...options.elevation!];
  elevation[5] = '55543234555';
  const world = sketchWorld({ ...options, elevation });
  const preview = world.previewPlacement({ placeable: 'great_dam', at: { x: 5, y: 5 }, source: 'user' });
  expect(preview).toMatchObject({ ok: true, summary: expect.stringContaining('5 levels high.') });
});

describe('dams on generated streams', () => {
  const from = { x: 10, y: 27 };
  const to = { x: 10, y: 31 };
  const crossing = [28, 29, 30].map((y) => ({ x: 10, y }));

  function buildCrossing(): World {
    const world = World.generate({ seed: 3, width: 64, height: 40, mode: 'creative', villagerCount: 1, autonomy: { enabled: false } });
    const result = world.place({ placeable: 'dam', at: crossing[1]!, source: 'user' });
    expect(result).toMatchObject({ accepted: true, tiles: crossing });
    return world;
  }

  it('finds the shortest path across both abutments and the wet spillway', () => {
    const world = buildCrossing();
    expect(world.map.featureAt(10, 29)?.dam?.spillway).toBe(true);
    expect(world.map.waterAt(10, 29)).toBe(1);
    const pathfinder = new Pathfinder(new WorldWalkability(world.map, world.kinds));
    expect(pathfinder.findPath(from, [to])).toEqual([...crossing, to]);
  });

  it('walks a villager from one bank to the other over every dam tile', () => {
    const world = buildCrossing();
    const { id } = world.villagers()[0]!;
    expect(world.holdVillager(id).ok).toBe(true);
    expect(world.placeVillager(id, from.x, from.y).ok).toBe(true);
    expect(world.releaseVillager(id).ok).toBe(true);
    expect(world.submitIntent({ villagerId: id, actionId: 'go_to', target: { type: 'tile', ...to }, source: 'director' }).accepted).toBe(true);
    let visits = 0;
    runUntil(world, () => {
      const { x, y } = world.villagers()[0]!;
      const next = crossing[visits];
      if (next?.x === x && next.y === y) visits++;
      return x === to.x && y === to.y;
    }, 15_000);
    expect(visits).toBe(crossing.length);
    expect(world.villagers()[0]).toMatchObject(to);
  });

  it.each([1, 2, 3, 7, 42])('seed %i has a stone dam and a great dam that drains over its spillway', (seed) => {
    const world = World.generate({ seed, width: 64, height: 40, villagerCount: 4, mode: 'creative' });
    const spring = world.features().find((feature) => feature.kind === 'spring')!;
    const before = world.water!;
    const course: number[] = [];
    for (let index = spring.x + spring.y * world.map.width; index >= 0; index = before.flowsTo[index]!) course.push(index);
    let valleyLength = 0;
    let longestValley = 0;
    for (const index of course.slice(0, -1)) {
      const { width } = world.map;
      const x = index % width;
      const y = Math.floor(index / width);
      const step = before.flowsTo[index]! - index;
      const dx = Math.abs(step) === 1 ? 0 : 1;
      const dy = 1 - dx;
      const crest = world.map.elevationAt(x, y) + 5;
      const highBank = (side: number): boolean => Array.from({ length: 6 }, (_, offset) => side * (offset + 1))
        .some((distance) => world.map.inBounds(x + distance * dx, y + distance * dy) &&
          world.map.elevationAt(x + distance * dx, y + distance * dy) >= crest);
      valleyLength = highBank(-1) && highBank(1) ? valleyLength + 1 : 0;
      longestValley = Math.max(longestValley, valleyLength);
    }
    expect(longestValley).toBeGreaterThanOrEqual(8);
    const points = course.map((index) => ({ x: index % world.map.width, y: Math.floor(index / world.map.width) }));
    expect(points.some((at) => world.previewPlacement({ placeable: 'dam', at, source: 'user' }).ok)).toBe(true);
    const candidates = points.flatMap((at) => {
      const request = { placeable: 'great_dam', at, source: 'user' as const };
      const preview = world.previewPlacement(request);
      if (!preview.ok || preview.advice.length > 0 || !/[45] levels high/.test(preview.summary) || lakeCount(preview.summary) < 12) return [];
      return [{ request, preview }];
    }).sort((a, b) => lakeCount(b.preview.summary) - lakeCount(a.preview.summary));
    const best = candidates[0];
    expect(best).toBeDefined();
    if (best === undefined) return;
    expect(world.place(best.request)).toMatchObject({ accepted: true, siteIds: [] });
    const spillway = world.features().find((feature) => feature.dam?.spillway);
    expect(spillway).toBeDefined();
    const index = spillway!.x + spillway!.y * world.map.width;
    const downstream = course.slice(course.indexOf(index));
    expect(downstream[0]).toBe(index);
    for (const tile of downstream) expect(world.water!.flowsTo[tile]).toBe(before.flowsTo[tile]);
    expect(world.water!.flowsTo[downstream.at(-1)!]).toBe(OFF_MAP);
  });
});

/** The saved village's x=28..48, y=6..26 crop, with 7 subtracted. Heights 10?12
 * are capped at 9, above the water and dam. The last row keeps the inlet off the map edge. */
const villageElevation = [
  '011222345678889999888',
  '001223345567788888888',
  '011223444566777777788',
  '111233444455666677778',
  '122234444445555666777',
  '233344444444444566677',
  '444444443322244555667',
  '556554333211124555667',
  '566654433210124445567',
  '666654433211124444567',
  '677655444322244444677',
  '777765444444444445677',
  '888776544445555555678',
  '999876554455566556678',
  '999876655555666666778',
  '899986666665555666789',
  '889987777766656667789',
  '889988877766666677899',
  '999999987766666778999',
  '999999988877667789999',
  '999999999888778889999',
  '999999999999999999999',
];

it('builds the saved-village stream dam in survival and holds the previewed lake', () => {
  const rows = villageElevation.map((_, y) => y === 20 ? '............S........' : '.....................');
  const base = sketchWorld({
    rows, elevation: villageElevation, autonomy: true,
    villagers: { mia: [3, 10], ash: [4, 10], kit: [5, 10] },
  });
  expect(base.applyUserEdit({ type: 'placeFeature', x: 1, y: 10, kind: 'storehouse' }).ok).toBe(true);
  const store = base.map.featureAt(1, 10)!;
  const world = World.restore(JSON.parse(JSON.stringify({
    ...base.snapshot(), mode: 'survival', stock: { [store.id]: { stone: 6, wood: 3 } },
  })));
  const before = world.water!;
  // The edge cuts off the rest of the northwest outlet. The inlet and pond are intact.
  expect(world.map.waterAt(12, 8)).toBe(3);
  expect(before.standing[12 + 8 * 21]).toBe(1);
  expect([...before.depth.slice(12 * 21, 13 * 21)].flatMap((depth, x) => depth > 0 ? [x] : [])).toEqual([11]);
  expect(world.map.waterAt(3, 4)).toBe(1);
  expect(before.flowsTo[3 + 4 * 21]).toBe(3 + 3 * 21);
  expect(world.map.waterAt(12, 20)).toBe(1);

  const bypassed = { placeable: 'dam', at: { x: 11, y: 12 }, source: 'user' } as const;
  expect(world.previewPlacement(bypassed).ok).toBe(false);
  const request = { ...bypassed, at: { x: 11, y: 14 } };
  const preview = world.previewPlacement(request);
  if (!preview.ok) throw new Error(preview.reason);
  expect(lakeCount(preview.summary)).toBeGreaterThanOrEqual(3);
  expect(preview).toMatchObject({ dam: { axis: 'row', spillway: request.at }, cost: { stone: 6, wood: 3 } });
  const placed = world.place(request);
  if (!placed.accepted) throw new Error(placed.reason);
  expect(placed.siteIds).toHaveLength(preview.tiles.length);
  runUntil(world, () => world.sites().length === 0, 600_000);
  const wall = world.features().filter((feature) => feature.kind === 'dam');
  expect(wall).toHaveLength(preview.tiles.length);
  expect(wall.every((feature) => feature.dam?.holding)).toBe(true);
  expect(world.storehouses()[0]?.stock).toEqual({});
  const spillway = wall.find((feature) => feature.dam?.spillway)!;
  expect(spillway.dam!.crest - 1).toBeGreaterThan(world.map.elevationAt(spillway.x, spillway.y));
  expect(world.water!.standing.reduce((count, flag, index) => count + (flag === 1 && before.standing[index] !== 1 ? 1 : 0), 0)).toBe(lakeCount(preview.summary));
});

function pond(): World {
  return sketchWorld({
    rows: ['.........', '.....S...', ...Array<string>(9).fill('.........')],
    elevation: [
      '999999999', '999998999', '999996999',
      '999222299', '999222299', '999222299', '999222299', '999222299',
      '999995999', '999994999', '999993999',
    ],
    villagers: { mia: [1, 1] },
  });
}

it('chooses the shorter bank-to-bank axis on a pond and raises its inflow side', () => {
  const world = pond();
  const request = { placeable: 'dam', at: { x: 4, y: 5 }, source: 'director' as const };
  const before = world.map.waterAt(4, 4);
  expect(before).toBe(3);
  const preview = world.previewPlacement(request);
  expect(preview).toMatchObject({
    ok: true, tiles: [2, 3, 4, 5, 6, 7].map((x) => ({ x, y: 5 })),
    dam: { axis: 'row', spillway: { x: 3, y: 5 } },
    summary: expect.stringContaining('Water rises 1 level behind the dam.'),
  });
  expect(world.place(request)).toMatchObject({ accepted: true });
  world.completeConstructionNow();
  expect(world.map.waterAt(4, 4)).toBe(before + 1);
  expect(world.map.waterAt(4, 6)).toBe(before);
});

it('uses the pond planner when a director directs a villager to build a dam', () => {
  const world = pond();
  world.setMode('survival');
  const at = { x: 3, y: 5 };
  const preview = world.previewPlacement({ placeable: 'dam', at, source: 'director' });
  if (!preview.ok) throw new Error(preview.reason);
  const intent = world.submitIntent({ villagerId: 'mia', actionId: 'build_dam', target: { type: 'tile', ...at }, source: 'director' });
  expect(intent).toMatchObject({ accepted: true });
  runUntil(world, () => world.sites().length > 0, 60_000);
  expect(world.sites().map(({ x, y }) => ({ x, y }))).toEqual(preview.tiles);
});

it('refuses a crossing dam on a different axis', () => {
  const world = pond();
  for (const y of [5, 6]) expect(world.applyUserEdit({ type: 'placeFeature', kind: 'dam', x: 5, y }).ok).toBe(true);
  const reply = world.previewPlacement({ placeable: 'dam', from: { x: 3, y: 5 }, to: { x: 6, y: 5 }, source: 'user' });
  expect(reply).toMatchObject({ ok: false, reason: expect.stringContaining(DAM_BUILT) });
});

it('absorbs the old wall beyond a drag and keeps it holding during construction and reload', () => {
  const world = pond();
  for (const x of [5, 6, 7]) expect(world.applyUserEdit({ type: 'placeFeature', kind: 'dam', x, y: 5 }).ok).toBe(true);
  const before = world.features().filter((feature) => feature.kind === 'dam');
  const water = world.water!.depth;
  world.setMode('survival');
  const request = { placeable: 'dam', from: { x: 3, y: 5 }, to: { x: 5, y: 5 }, source: 'user' as const };
  const preview = world.previewPlacement(request);
  if (!preview.ok) throw new Error(preview.reason);
  expect(preview).toMatchObject({
    ok: true, tiles: [2, 3, 4, 5, 6, 7].map((x) => ({ x, y: 5 })), pieces: 3, cost: { stone: 6, wood: 3 }, workMs: 36_000,
  });
  expect(world.place(request)).toMatchObject({ accepted: true, cost: { stone: 6, wood: 3 } });
  const restored = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
  expect(restored.sites()).toHaveLength(3);
  expect(restored.water!.depth).toEqual(water);
  for (const feature of before) expect(restored.map.featureAt(feature.x, feature.y)?.dam).toEqual(feature.dam);
  restored.completeConstructionNow();
  const wall = restored.features().filter((feature) => feature.kind === 'dam');
  expect(wall).toHaveLength(6);
  expect(new Set(wall.map((feature) => feature.dam?.group)).size).toBe(1);
  expect(wall.filter((feature) => feature.dam?.spillway)).toHaveLength(1);
  expect(wall.every((feature) => feature.dam?.crest === 7 && feature.dam.holding && feature.pendingDam === undefined)).toBe(true);
});

it('refuses a site where the tied crest only raises the spillway, and never falls back to one level', () => {
  const options = valley();
  const elevation = [...options.elevation!];
  elevation[2] = '99999499999';
  elevation[3] = '99999499999';
  elevation[4] = '99999399999';
  elevation[5] = '33333233333';
  const oneLevel = sketchWorld({ ...options, elevation });
  const request = { placeable: 'dam', at: { x: 5, y: 5 }, source: 'user' as const };
  expect(oneLevel.previewPlacement(request)).toMatchObject({ ok: false, reason: DAM_NO_LAKE });

  elevation[5] = '99943234999';
  const dryLake = sketchWorld({ ...options, elevation });
  expect(dryLake.previewPlacement(request)).toMatchObject({ ok: false, reason: DAM_NO_LAKE });
});

it.each([false, true])('loads a legacy dam above a three-deep pond (joined: %s)', (joined) => {
  const world = pond();
  const xs = joined ? [5, 6] : [5];
  for (const x of xs) expect(world.map.waterAt(x, 5)).toBe(3);
  for (const x of xs) expect(world.applyUserEdit({ type: 'placeFeature', kind: 'dam', x, y: 5 }).ok).toBe(true);
  const saved = world.snapshot();
  const loaded = World.restore(JSON.parse(JSON.stringify({
    ...saved, features: saved.features.map(({ dam: _dam, ...feature }) => feature),
  })));
  const dams = loaded.features().filter((feature) => feature.kind === 'dam');
  expect(dams.map((feature) => feature.x)).toEqual(xs);
  expect(dams.every((feature) => feature.dam?.crest === 7)).toBe(true);
  expect(dams.filter((feature) => feature.dam?.spillway)).toHaveLength(1);
});
