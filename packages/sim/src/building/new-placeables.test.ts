import { describe, expect, it } from 'vitest';
import { sketchWorld, runUntil, type SketchOptions } from '../testing/sketch-world.js';
import { footprintOf } from '../world/kinds.js';
import type { PlaceableCategory } from './placeables.js';

interface Row {
  readonly id: string;
  readonly category: PlaceableCategory;
  readonly w: number;
  readonly h: number;
  readonly cost: Record<string, number>;
  readonly seconds: number;
  readonly walkable?: true;
  readonly instant?: true;
  readonly onWater?: true;
}

/** The catalogue as specified: footprint, cost and work for every new thing a town can have. */
const TABLE: readonly Row[] = [
  { id: 'shop', category: 'housing', w: 3, h: 2, cost: { wood: 8, stone: 4 }, seconds: 60 },
  { id: 'tavern', category: 'housing', w: 3, h: 3, cost: { wood: 12, stone: 6 }, seconds: 90 },
  { id: 'townhouse', category: 'housing', w: 2, h: 2, cost: { wood: 8, stone: 4 }, seconds: 60 },
  { id: 'workshop', category: 'housing', w: 3, h: 2, cost: { wood: 8, stone: 6 }, seconds: 60 },
  { id: 'watchtower', category: 'infrastructure', w: 2, h: 2, cost: { wood: 4, stone: 10 }, seconds: 80 },
  { id: 'stone_keep', category: 'housing', w: 4, h: 4, cost: { wood: 10, stone: 30 }, seconds: 240 },
  { id: 'fountain', category: 'decoration', w: 2, h: 2, cost: { stone: 8 }, seconds: 40 },
  { id: 'statue', category: 'decoration', w: 1, h: 1, cost: { stone: 4 }, seconds: 30 },
  { id: 'bench', category: 'decoration', w: 2, h: 1, cost: { wood: 2 }, seconds: 8 },
  { id: 'campfire', category: 'decoration', w: 1, h: 1, cost: { wood: 2, stone: 1 }, seconds: 8 },
  { id: 'signpost', category: 'decoration', w: 1, h: 1, cost: { wood: 1 }, seconds: 5, walkable: true },
  { id: 'hay_bale', category: 'farming', w: 1, h: 1, cost: {}, seconds: 0, instant: true },
  { id: 'barrel', category: 'decoration', w: 1, h: 1, cost: { wood: 2 }, seconds: 6 },
  { id: 'crate', category: 'decoration', w: 1, h: 1, cost: { wood: 3 }, seconds: 8 },
  { id: 'sacks', category: 'farming', w: 1, h: 1, cost: { wood: 1 }, seconds: 5 },
  { id: 'woodpile', category: 'decoration', w: 1, h: 1, cost: { wood: 3 }, seconds: 8 },
  { id: 'flower_planter', category: 'decoration', w: 1, h: 1, cost: { wood: 2 }, seconds: 6 },
  { id: 'scarecrow', category: 'farming', w: 1, h: 1, cost: { wood: 2 }, seconds: 8 },
  { id: 'cart', category: 'decoration', w: 2, h: 1, cost: { wood: 4 }, seconds: 20 },
  { id: 'wagon', category: 'decoration', w: 2, h: 1, cost: { wood: 6 }, seconds: 30 },
  { id: 'rowboat', category: 'decoration', w: 2, h: 1, cost: { wood: 4 }, seconds: 25, onWater: true },
];

const SHELTERS = ['shop', 'tavern', 'townhouse', 'workshop', 'watchtower', 'stone_keep'];

const FIELD: SketchOptions = {
  rows: Array.from({ length: 12 }, () => '.'.repeat(20)),
  villagers: { mia: [1, 1], otto: [18, 10] },
};

/** A stream along row 3, for the rowboat. */
const STREAM: SketchOptions = {
  rows: ['................', '................', '................', 'oS..............', '................', '................', '................', '................'],
  elevation: ['9999999999999999', '9999999999999999', '9999999999999999', '9876543210000000', '9999999999999999', '9999999999999999', '9999999999999999', '9999999999999999'],
  villagers: { mia: [3, 1], otto: [3, 6] },
};

describe('more things for a bustling town: catalogue data', () => {
  const world = sketchWorld(FIELD);

  it.each(TABLE)('$id: category, footprint, cost and work are as specified', (row) => {
    expect(world.placeables.get(row.id)).toMatchObject({
      id: row.id,
      category: row.category,
      footprint: { w: row.w, h: row.h },
      cost: row.cost,
      workMs: row.seconds * 1000,
      instant: row.instant === true,
      becomes: { feature: row.id },
      custom: false,
    });
    const kind = world.kinds.features.require(row.id);
    expect(footprintOf(kind)).toEqual({ w: row.w, h: row.h });
    expect(kind.blocksMovement).toBe(row.walkable !== true);
    expect(kind.blocksWater).toBe(false);
    expect(kind.placeableOnWater).toBe(row.onWater === true);
  });

  it('the six buildings count as shelter in storms, like the hut', () => {
    for (const id of ['hut', ...SHELTERS]) expect(world.kinds.features.require(id).tags, id).toContain('shelter');
    for (const row of TABLE.filter((r) => !SHELTERS.includes(r.id))) expect(world.kinds.features.require(row.id).tags, row.id).not.toContain('shelter');
  });

  it('villagers take shelter at the nearest of them in a storm', () => {
    const w = sketchWorld({ ...FIELD, rows: FIELD.rows.map((r, y) => (y === 0 ? '....T...............' : r)) });
    w.applyUserEdit({ type: 'placeFeature', x: 12, y: 8, kind: 'tavern' });
    w.setWeather('storm', 5 * 60_000);
    const target = w.villager('otto')?.task;
    expect(target?.actionId).toBe('shelter');
    w.step(60_000);
    const otto = w.villager('otto');
    expect(Math.max(Math.abs((otto?.x ?? 0) - 13), Math.abs((otto?.y ?? 0) - 9))).toBeLessThanOrEqual(2);
  });

  it('is shown to the director with the animals category, and the schema accepts each id', () => {
    const listed = world.describePlaceables();
    const ids = listed.placeables.map((p) => p.id);
    for (const row of TABLE) expect(ids).toContain(row.id);
    expect(new Set(listed.placeables.map((p) => p.category))).toEqual(new Set(['infrastructure', 'farming', 'housing', 'decoration', 'animals']));
    const schema = JSON.stringify(listed.placementSchema);
    for (const row of TABLE) expect(schema).toContain(`"${row.id}"`);
  });
});

describe('every new placeable is placed and built', () => {
  it.each(TABLE.filter((r) => r.onWater !== true))('$id is placed as a construction site (or at once) and finishes as one feature', (row) => {
    const world = sketchWorld({ ...FIELD, mode: 'survival' });
    const r = world.place({ placeable: row.id, at: { x: 8, y: 5 }, source: 'user' });
    expect(r).toMatchObject({ accepted: true, cost: row.cost });
    if (!r.accepted) return;
    expect(r.tiles).toHaveLength(row.w * row.h);
    if (row.instant === true) {
      expect(world.sites()).toEqual([]);
      expect(r.siteIds).toEqual([]);
    } else {
      expect(world.sites()).toHaveLength(1);
      expect(world.sites()[0]?.site).toMatchObject({ placeable: row.id, needs: row.cost, workTotalMs: row.seconds * 1000, becomes: { feature: row.id } });
      expect(world.completeConstructionNow()).toBe(1);
    }
    expect(world.features()).toContainEqual(expect.objectContaining({ kind: row.id, x: 8, y: 5, w: row.w, h: row.h, placedBy: 'user' }));
    const blocked = world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'tile', x: 8, y: 5 }, source: 'user' });
    if (row.walkable === true) expect(blocked).toMatchObject({ accepted: true });
    else expect(world.map.featureAt(8, 5)?.kind).toBe(row.id);
  });

  it('a rowboat is placed on the water and built', () => {
    const world = sketchWorld({ ...STREAM, mode: 'survival' });
    expect(world.place({ placeable: 'rowboat', near: 'mia', source: 'director' })).toMatchObject({ accepted: true, cost: { wood: 4 } });
    expect(world.sites()[0]?.site).toMatchObject({ placeable: 'rowboat', workTotalMs: 25_000 });
    world.completeConstructionNow();
    const boat = world.features().find((f) => f.kind === 'rowboat');
    expect(boat).toMatchObject({ w: 2, h: 1 });
    expect(world.map.waterAt(boat?.x ?? 0, boat?.y ?? 0)).toBeGreaterThan(0);
    expect(world.map.waterAt((boat?.x ?? 0) + 1, boat?.y ?? 0)).toBeGreaterThan(0);
  });

  it('a signpost does not block walking and is not cleared by building; the rest block', () => {
    const world = sketchWorld(FIELD);
    world.applyUserEdit({ type: 'placeFeature', x: 5, y: 1, kind: 'signpost' });
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'tile', x: 5, y: 1 }, source: 'user' })).toMatchObject({ accepted: true });
    world.step(10_000);
    expect(world.villager('mia')).toMatchObject({ x: 5, y: 1 });
    // The signpost is a built thing, not litter: a placement cannot clear it away.
    expect(world.place({ placeable: 'well', at: { x: 5, y: 1 }, source: 'director' })).toMatchObject({ accepted: false, reason: expect.stringContaining('signpost') });
    for (const id of ['bench', 'cart', 'fountain', 'hay_bale', 'statue']) {
      world.applyUserEdit({ type: 'placeFeature', x: 10, y: 6, kind: id });
      expect(world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'tile', x: 10, y: 6 }, source: 'user' })).toMatchObject({ accepted: true });
      world.step(30_000);
      expect({ x: world.villager('mia')?.x, y: world.villager('mia')?.y }, id).not.toEqual({ x: 10, y: 6 });
    }
  });
});

describe('villagers build them, from their own materials', () => {
  it('scripted life gathers the wood and stone and raises a bench, a cart, a statue and a townhouse', () => {
    const rows = [
      '.T.T.T.T.T.T.T.T....',
      '....................',
      '....................',
      '....................',
      '....................',
      '....................',
      '....................',
      '....................',
      '.o.o.o.o.o.o.o.o....',
      '.o.o.o.o.o.o.o.o....',
      '....................',
      '....................',
    ];
    const world = sketchWorld({ rows, villagers: { mia: [10, 5], otto: [12, 6], ada: [8, 6] }, autonomy: true, mode: 'survival' });
    const wanted = ['bench', 'cart', 'statue', 'townhouse'];
    wanted.forEach((id, i) => expect(world.place({ placeable: id, at: { x: 4 + i * 3, y: 4 }, source: 'user' })).toMatchObject({ accepted: true }));
    runUntil(world, () => world.sites().length === 0, 60 * 60_000);
    for (const id of wanted) expect(world.features().some((f) => f.kind === id), id).toBe(true);
  });
});
