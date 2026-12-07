import { describe, expect, it } from 'vitest';
import { runUntil, sketchWorld } from '../testing/sketch-world.js';
import { World } from '../world.js';

/**
 * A field with two ripe crops and a bare tilled tile between them.
 * Y is a crop on tilled soil, " is bare tilled soil.
 */
const FIELD = {
  rows: ['.......', '..Y"Y..', '.......'],
  villagers: { mia: [0, 2] as const },
};

const crop = { x: 2, y: 1 };
const bare = { x: 3, y: 1 };
const other = { x: 4, y: 1 };

describe('a scarecrow on a field', () => {
  it('is the only stock piece that may stand on farmland', () => {
    const world = sketchWorld(FIELD);
    expect(world.placeables.all().filter((piece) => piece.standsOnField === true).map((piece) => piece.id)).toEqual(['scarecrow']);
  });

  it('stands on a bare field tile, and a hay bale or a barrel still may not', () => {
    const world = sketchWorld(FIELD);
    expect(world.place({ placeable: 'hay_bale', at: bare, source: 'user' })).toMatchObject({
      accepted: false,
      reason: expect.stringContaining('tilled soil'),
    });
    expect(world.place({ placeable: 'barrel', at: bare, source: 'user' })).toMatchObject({
      accepted: false,
      reason: expect.stringContaining('build beside it'),
    });
    expect(world.map.featureAt(bare.x, bare.y)).toBeUndefined();
    expect(world.place({ placeable: 'scarecrow', at: bare, source: 'user' })).toMatchObject({ accepted: true });
    expect(world.map.featureAt(bare.x, bare.y)?.kind).toBe('scarecrow');
    expect(world.map.groundAt(bare.x, bare.y)).toBe('tilled_soil');
  });

  it('replaces the crop on one tile, and sowing and harvesting skip that tile until it is removed', () => {
    const world = sketchWorld(FIELD);
    expect(world.place({ placeable: 'scarecrow', at: crop, source: 'user' })).toMatchObject({ accepted: true });
    expect(world.map.featureAt(crop.x, crop.y)?.kind).toBe('scarecrow');
    expect(world.map.groundAt(crop.x, crop.y)).toBe('tilled_soil');
    // The other crop is untouched.
    expect(world.map.featureAt(other.x, other.y)?.kind).toBe('crop_ripe');

    const sow = (x: number, y: number) => world.submitIntent({ villagerId: 'mia', actionId: 'sow', target: { type: 'tile', x, y }, source: 'user' });
    const harvest = (x: number, y: number) => world.submitIntent({ villagerId: 'mia', actionId: 'harvest', target: { type: 'tile', x, y }, source: 'user' });
    expect(sow(crop.x, crop.y).accepted).toBe(false);
    expect(harvest(crop.x, crop.y).accepted).toBe(false);
    expect(sow(bare.x, bare.y).accepted).toBe(true);
    runUntil(world, () => world.villager('mia')?.task === null);
    expect(world.map.featureAt(bare.x, bare.y)?.kind).toBe('crop_seedling');
    expect(harvest(other.x, other.y).accepted).toBe(true);
    runUntil(world, () => world.villager('mia')?.task === null);
    expect(world.map.featureAt(other.x, other.y)).toBeUndefined();

    expect(world.applyUserEdit({ type: 'removeFeature', x: crop.x, y: crop.y })).toEqual({ ok: true });
    expect(world.map.featureAt(crop.x, crop.y)).toBeUndefined();
    expect(world.map.groundAt(crop.x, crop.y)).toBe('tilled_soil');
    expect(sow(crop.x, crop.y).accepted).toBe(true);
    runUntil(world, () => world.villager('mia')?.task === null);
    expect(world.map.featureAt(crop.x, crop.y)?.kind).toBe('crop_seedling');
  });

  it('prefers standing in or beside a field, and still allows a spot further off', () => {
    const world = sketchWorld(FIELD);
    const far = world.previewPlacement({ placeable: 'scarecrow', at: { x: 0, y: 0 }, source: 'user' });
    const onField = world.previewPlacement({ placeable: 'scarecrow', at: crop, source: 'user' });
    const beside = world.previewPlacement({ placeable: 'scarecrow', at: { x: 1, y: 1 }, source: 'user' });
    expect(far.ok && far.advice.join(' ')).toMatch(/in or beside a field/);
    expect(onField.ok && onField.advice).toEqual([]);
    expect(beside.ok && beside.advice).toEqual([]);
    expect(world.place({ placeable: 'scarecrow', at: { x: 0, y: 0 }, source: 'user' }).accepted).toBe(true);
  });

  it('saves and restores the scarecrow on its field', () => {
    const world = sketchWorld(FIELD);
    expect(world.place({ placeable: 'scarecrow', at: crop, source: 'user' }).accepted).toBe(true);
    const restored = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
    expect(restored.map.featureAt(crop.x, crop.y)?.kind).toBe('scarecrow');
    expect(restored.map.groundAt(crop.x, crop.y)).toBe('tilled_soil');
    expect(restored.map.featureAt(other.x, other.y)?.kind).toBe('crop_ripe');
    const sow = restored.submitIntent({ villagerId: 'mia', actionId: 'sow', target: { type: 'tile', x: crop.x, y: crop.y }, source: 'user' });
    expect(sow.accepted).toBe(false);
    expect(restored.applyUserEdit({ type: 'removeFeature', x: crop.x, y: crop.y })).toEqual({ ok: true });
    expect(restored.map.groundAt(crop.x, crop.y)).toBe('tilled_soil');
    expect(restored.submitIntent({ villagerId: 'mia', actionId: 'sow', target: { type: 'tile', x: crop.x, y: crop.y }, source: 'user' }).accepted).toBe(true);
  });

  it('clears the crop for a construction site in survival and leaves the soil tilled', () => {
    const world = sketchWorld({ ...FIELD, mode: 'survival' });
    expect(world.place({ placeable: 'scarecrow', at: crop, source: 'user' })).toMatchObject({ accepted: true });
    expect(world.map.featureAt(crop.x, crop.y)).toMatchObject({ kind: 'construction_site', site: { placeable: 'scarecrow' } });
    expect(world.map.groundAt(crop.x, crop.y)).toBe('tilled_soil');
    expect(world.map.featureAt(other.x, other.y)?.kind).toBe('crop_ripe');
  });
});
