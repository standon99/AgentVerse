import { describe, expect, it } from 'vitest';
import { runUntil, sketchWorld, type SketchOptions } from '../testing/sketch-world.js';
import { World } from '../world.js';
import { OFF_MAP } from '../water/water-system.js';
import { DAM_BUILT, DAM_NO_WATER, DAM_NOT_STRAIGHT, DAM_TOO_FLAT } from './dam-planner.js';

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
  if (tweaks.notch === true) elevation[3] = '22222228999';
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
  it('extends each end into high ground, and the spillway is the lowest tile of the stream', () => {
    const world = sketchWorld(valley());
    const preview = world.previewPlacement({ placeable: 'dam', at: { x: 5, y: 5 }, source: 'user' });
    if (!preview.ok) throw new Error(preview.reason);
    expect(preview.tiles).toEqual([{ x: 3, y: 5 }, { x: 4, y: 5 }, { x: 5, y: 5 }, { x: 6, y: 5 }, { x: 7, y: 5 }]);
    expect(preview.tileKinds.every((kind) => kind === 'dam')).toBe(true);
    expect(preview.summary).toContain('Stone dam, 5 tiles.');
    expect(preview.cost).toEqual({ stone: 10, wood: 5 });
    const placed = world.place({ placeable: 'dam', at: { x: 5, y: 5 }, source: 'user' });
    expect(placed).toMatchObject({ accepted: true, siteIds: [], cost: {} });
    const dams = world.features().filter((f) => f.kind === 'dam');
    expect(dams).toHaveLength(5);
    const spillway = dams.find((f) => f.dam?.spillway === true);
    expect(spillway).toMatchObject({ x: 5, y: 5, dam: { axis: 'row', spillway: true, holding: true } });
    expect(dams.filter((f) => f.dam?.spillway === true)).toHaveLength(1);
    expect(world.map.waterAt(5, 5)).toBe(1);
    expect(world.water?.standing[5 + 5 * world.map.width]).toBe(0);
  });

  it('refuses flat land, a dry line, a line that is not straight, and a line through something built', () => {
    const flatRows = Array.from({ length: 28 }, () => '.'.repeat(10));
    const spring = flatRows[14]?.split('') ?? [];
    spring[1] = 'S';
    flatRows[14] = spring.join('');
    const elevation = Array.from({ length: 28 }, () => '4444434444');
    elevation[14] = '9333333330';
    const flat = sketchWorld({ rows: flatRows, elevation, villagers: { mia: [1, 1] } });
    expect(flat.previewPlacement({ placeable: 'dam', at: { x: 5, y: 14 }, source: 'user' })).toMatchObject({ ok: false, reason: DAM_TOO_FLAT });

    const world = sketchWorld(valley());
    expect(world.previewPlacement({ placeable: 'dam', from: { x: 0, y: 0 }, to: { x: 4, y: 0 }, source: 'user' })).toMatchObject({ ok: false, reason: DAM_NO_WATER });
    expect(world.previewPlacement({ placeable: 'dam', at: { x: 0, y: 0 }, source: 'user' }).ok === false && world.previewPlacement({ placeable: 'dam', at: { x: 0, y: 0 }, source: 'user' })).toMatchObject({ ok: false, reason: 'There is no running water at 0,0 for a dam to cross.' });
    expect(world.previewPlacement({ placeable: 'dam', from: { x: 0, y: 0 }, to: { x: 2, y: 2 }, source: 'user' })).toMatchObject({ ok: false, reason: DAM_NOT_STRAIGHT });

    world.applyUserEdit({ type: 'placeFeature', x: 3, y: 5, kind: 'wall' });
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
    const preview = world.previewPlacement({ placeable: 'dam', at: { x: 5, y: 5 }, source: 'user' });
    if (!preview.ok) throw new Error(preview.reason);
    expect(preview.advice.join(' ')).toMatch(/The water would leave the valley at \d+,\d+ before it reached the spillway/);
    expect(world.place({ placeable: 'dam', at: { x: 5, y: 5 }, source: 'user' }).accepted).toBe(true);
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
    // Every tile shares the crest above the lowest ground under the run, and the spillway is over that ground.
    const lowest = Math.min(...dams.map((f) => loaded.map.elevationAt(f.x, f.y)));
    expect(dams.every((f) => f.dam?.crest === lowest + 2)).toBe(true);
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
  expect(preview).toMatchObject({ ok: true, summary: expect.stringContaining('3 levels high.') });
});

describe('dams on generated streams', () => {
  it.each([1, 2, 3, 7, 42])('seed %i has a stone dam and a great dam that drains over its spillway', (seed) => {
    const world = World.generate({ seed, villagerCount: 4, mode: 'creative' });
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
