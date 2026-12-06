import { describe, expect, it } from 'vitest';
import { sketchWorld } from './testing/sketch-world.js';
import type { UserEdit, World } from './world.js';

/** A stream along row 6, a hut at (1,1), trees at (6,2) and (7,3), a lone rock at (4,4). */
function yard(): World {
  const world = sketchWorld({
    rows: ['..........', '.h........', '..........', '.......T..', '....o.....', '..........', 'oS........', '..........'],
    elevation: ['9999999999', '9999999999', '9999999999', '9999999999', '9999999999', '9999999999', '9876543210', '9999999999'],
    villagers: { mia: [3, 2], otto: [8, 6] },
  });
  world.applyUserEdit({ type: 'placeFeature', x: 6, y: 2, kind: 'tree' });
  return world;
}

/**
 * The preview must say exactly what the real edit says, and change nothing; run on a fresh world
 * each time because the real edit does change it.
 */
function agree(edit: UserEdit): { ok: boolean; reason?: string } {
  const preview = yard();
  const before = JSON.stringify(preview.snapshot());
  const said = preview.previewUserEdit(edit);
  expect(JSON.stringify(preview.snapshot())).toBe(before);
  const done = yard().applyUserEdit(edit);
  expect(said).toEqual(done);
  return said;
}

describe('previewUserEdit agrees with applyUserEdit', () => {
  it('placing a feature: allowed, unknown, off the map, running off the map, in water', () => {
    expect(agree({ type: 'placeFeature', x: 3, y: 5, kind: 'tree' })).toEqual({ ok: true });
    expect(agree({ type: 'placeFeature', x: 3, y: 5, kind: 'castle' })).toMatchObject({ ok: false, reason: 'unknown feature kind "castle"' });
    expect(agree({ type: 'placeFeature', x: 3, y: 5, kind: 'construction_site' })).toMatchObject({ ok: false });
    expect(agree({ type: 'placeFeature', x: -1, y: 2, kind: 'tree' })).toMatchObject({ ok: false, reason: 'tile -1,2 is off the map' });
    expect(agree({ type: 'placeFeature', x: 2.5, y: 2, kind: 'tree' })).toMatchObject({ ok: false });
    // Multi-tile: a 3 by 3 tavern at the map's edge, and a hut with one tile in the stream.
    expect(agree({ type: 'placeFeature', x: 8, y: 2, kind: 'tavern' })).toMatchObject({ ok: false, reason: 'a 3 by 3 tavern at 8,2 runs off the map' });
    expect(agree({ type: 'placeFeature', x: 5, y: 5, kind: 'hut' })).toMatchObject({ ok: false, reason: 'a hut cannot stand in water' });
    expect(agree({ type: 'placeFeature', x: 5, y: 3, kind: 'tavern' })).toEqual({ ok: true });
    // Dams and bridges belong on water; a rowboat must be on all water.
    expect(agree({ type: 'placeFeature', x: 4, y: 6, kind: 'dam' })).toEqual({ ok: true });
    expect(agree({ type: 'placeFeature', x: 4, y: 6, kind: 'rowboat' })).toEqual({ ok: true });
    expect(agree({ type: 'placeFeature', x: 4, y: 5, kind: 'rowboat' })).toMatchObject({ ok: false, reason: expect.stringContaining('only be put on water') });
  });

  it('removing a feature: any tile of a multi-tile one, nothing there, off the map', () => {
    expect(agree({ type: 'removeFeature', x: 6, y: 2 })).toEqual({ ok: true });
    expect(agree({ type: 'removeFeature', x: 2, y: 2 })).toEqual({ ok: true }); // the hut's lower right tile
    expect(agree({ type: 'removeFeature', x: 5, y: 5 })).toMatchObject({ ok: false, reason: 'nothing to remove at 5,5' });
    expect(agree({ type: 'removeFeature', x: 99, y: 5 })).toMatchObject({ ok: false, reason: 'tile 99,5 is off the map' });
  });

  it('moving a feature: the whole footprint has to fit, dry, on the map', () => {
    expect(agree({ type: 'moveFeature', from: { x: 2, y: 2 }, to: { x: 4, y: 0 } })).toEqual({ ok: true });
    expect(agree({ type: 'moveFeature', from: { x: 1, y: 1 }, to: { x: 1, y: 1 } })).toEqual({ ok: true });
    expect(agree({ type: 'moveFeature', from: { x: 5, y: 5 }, to: { x: 4, y: 0 } })).toMatchObject({ ok: false, reason: 'there is nothing to move at 5,5' });
    expect(agree({ type: 'moveFeature', from: { x: 1, y: 1 }, to: { x: 9, y: 0 } })).toMatchObject({ ok: false, reason: 'the 2 by 2 footprint does not fit on the map at 9,0' });
    // Overlapping the tree at 6,2 with only one tile of the hut.
    expect(agree({ type: 'moveFeature', from: { x: 1, y: 1 }, to: { x: 5, y: 1 } })).toMatchObject({ ok: false, reason: 'a tree is in the way at 5,1' });
    expect(agree({ type: 'moveFeature', from: { x: 1, y: 1 }, to: { x: 3, y: 5 } })).toMatchObject({ ok: false, reason: 'a hut cannot stand in water' });
  });

  it('setting ground, elevation and zones', () => {
    expect(agree({ type: 'setGround', x: 3, y: 3, ground: 'road' })).toEqual({ ok: true });
    expect(agree({ type: 'setGround', x: 3, y: 3, ground: 'lava' })).toMatchObject({ ok: false, reason: 'unknown ground kind "lava"' });
    expect(agree({ type: 'setGround', x: 30, y: 3, ground: 'road' })).toMatchObject({ ok: false, reason: 'tile 30,3 is off the map' });
    expect(agree({ type: 'setElevation', x: 3, y: 3, elevation: 4 })).toEqual({ ok: true });
    expect(agree({ type: 'setElevation', x: 3, y: -3, elevation: 4 })).toMatchObject({ ok: false });
    expect(agree({ type: 'protectZone', id: 'z', label: 'garden', rect: { x0: 0, y0: 0, x1: 2, y1: 2 } })).toEqual({ ok: true });
    expect(agree({ type: 'unprotectZone', id: 'nope' })).toMatchObject({ ok: false, reason: 'there is no zone nope' });
  });

  it('removing an animal by id', () => {
    const world = sketchWorld({ rows: ['......', '......'], villagers: { mia: [0, 0] } });
    world.place({ placeable: 'sheep', at: { x: 3, y: 1 }, source: 'user' });
    const id = world.animals()[0]?.id ?? '';
    expect(world.previewUserEdit({ type: 'removeAnimal', id: 'a99' })).toEqual({ ok: false, reason: 'there is no animal "a99"' });
    expect(world.previewUserEdit({ type: 'removeAnimal', id })).toEqual({ ok: true });
    expect(world.animals()).toHaveLength(1);
    expect(world.applyUserEdit({ type: 'removeAnimal', id })).toEqual({ ok: true });
    expect(world.animals()).toHaveLength(0);
  });

  it('a refused preview leaves the same refusal for a second duplicate zone', () => {
    const world = yard();
    world.applyUserEdit({ type: 'protectZone', id: 'z', label: 'garden', rect: { x0: 0, y0: 0, x1: 2, y1: 2 } });
    const edit: UserEdit = { type: 'protectZone', id: 'z', label: 'again', rect: { x0: 0, y0: 0, x1: 1, y1: 1 } };
    expect(world.previewUserEdit(edit)).toEqual(world.applyUserEdit(edit));
    expect(world.previewUserEdit(edit)).toEqual({ ok: false, reason: 'zone z already exists' });
  });
});
