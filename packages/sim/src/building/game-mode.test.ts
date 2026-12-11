import { describe, expect, it } from 'vitest';
import { runUntil, sketchWorld } from '../testing/sketch-world.js';
import { World, type UserEdit } from '../world.js';

const yard = {
  rows: ['............', '............', '..T.........', '............', '............', '............', '............', '............'],
  villagers: { mia: [0, 0] as const },
};

describe('game modes', () => {
  it('persists both modes and treats an old save as Creative', () => {
    const world = World.generate({ seed: 3, villagerCount: 1 });
    expect(world.mode).toBe('survival');
    expect(World.restore(world.snapshot()).mode).toBe('survival');
    world.setMode('creative');
    expect(World.restore(world.snapshot()).mode).toBe('creative');
    const { mode, ...old } = world.snapshot();
    expect(mode).toBe('creative');
    expect(World.restore(old).mode).toBe('creative');
  });

  it('finishes open work when switching to Creative and places Creative user builds for free', () => {
    const world = sketchWorld({ ...yard, mode: 'survival' });
    const hut = { placeable: 'hut', at: { x: 4, y: 3 }, source: 'user' } as const;
    expect(world.place(hut)).toMatchObject({ accepted: true, cost: { wood: 6, stone: 2 } });
    expect(world.map.featureAt(4, 3)?.kind).toBe('construction_site');
    expect(world.finishUserConstruction()).toMatchObject({ ok: false, reason: expect.stringContaining('switch to Creative') });
    world.setMode('creative');
    expect(world.sites()).toEqual([]);
    expect(world.map.featureAt(4, 3)?.kind).toBe('hut');
    expect(world.place({ ...hut, at: { x: 9, y: 3 } })).toMatchObject({ accepted: true, cost: {}, siteIds: [] });
    expect(world.map.featureAt(9, 3)?.kind).toBe('hut');
    expect(world.resources()).toEqual({ wood: 0, stone: 0 });
    expect(world.finishUserConstruction()).toEqual({ ok: false, reason: 'There is nothing being built.' });
    for (const [mode, x] of [['creative', 2], ['survival', 8]] as const) {
      world.setMode(mode);
      expect(world.place({ placeable: 'well', at: { x, y: 6 }, source: 'director' })).toMatchObject({ accepted: true });
      expect(world.map.featureAt(x, 6)?.kind).toBe(mode === 'creative' ? 'well' : 'construction_site');
    }
    expect(world.applyUserEdit({ type: 'removeFeature', x: 4, y: 3 })).toEqual({ ok: true });
  });

  it('refuses hand edits with the same reason before and during the edit', () => {
    const world = sketchWorld({ ...yard, mode: 'survival' });
    const edits: [UserEdit, string][] = [
      [{ type: 'placeFeature', x: 5, y: 1, kind: 'rock' }, 'cannot be placed by hand'],
      [{ type: 'placeFeature', x: 5, y: 1, kind: 'hut' }, 'place it as a construction site'],
      [{ type: 'removeFeature', x: 2, y: 2 }, 'cannot be removed by hand'],
      [{ type: 'moveFeature', from: { x: 2, y: 2 }, to: { x: 3, y: 2 } }, 'cannot be moved by hand'],
      [{ type: 'setGround', x: 4, y: 4, ground: 'sand' }, 'ground cannot be painted'],
      [{ type: 'restoreGround', x: 4, y: 4, ground: 'sand' }, 'ground cannot be painted'],
      [{ type: 'setElevation', x: 4, y: 4, elevation: 6 }, 'land cannot be raised or lowered'],
      [{ type: 'holdWeather', weather: 'clear' }, 'weather cannot be chosen'],
      [{ type: 'removeAnimal', id: 'a1' }, 'animals cannot be removed by hand'],
    ];
    for (const [edit, reason] of edits) {
      const refusal = { ok: false, reason: expect.stringContaining(reason) };
      expect(world.previewUserEdit(edit)).toMatchObject(refusal);
      expect(world.applyUserEdit(edit)).toMatchObject(refusal);
    }
    const animal = { placeable: 'sheep', at: { x: 5, y: 1 }, source: 'user' } as const;
    expect(world.previewPlacement(animal)).toMatchObject({ ok: false, reason: expect.stringContaining('animals cannot be placed by hand') });
    expect(world.place(animal)).toMatchObject({ accepted: false, reason: expect.stringContaining('animals cannot be placed by hand') });
    world.setMode('creative');
    expect(world.applyUserEdit({ type: 'holdWeather', weather: 'fog' })).toEqual({ ok: true });
    world.setMode('survival');
    expect(world.weather.held).toBeUndefined();
  });
});

describe('building materials', () => {
  it('counts storehouse stock and carried materials, excluding deliveries', () => {
    const base = sketchWorld(yard);
    base.place({ placeable: 'storehouse', at: { x: 5, y: 1 }, source: 'user' });
    base.setMode('survival');
    base.place({ placeable: 'hut', at: { x: 8, y: 5 }, source: 'user' });
    const snapshot = base.snapshot();
    const store = base.storehouses()[0]!;
    const world = World.restore({
      ...snapshot,
      stock: { [store.id]: { wood: 5, stone: 1 } },
      villagers: snapshot.villagers.map((v) => ({ ...v, inventory: { wood: 3, stone: 1 } })),
      features: snapshot.features.map((f) => f.site ? { ...f, site: { ...f.site, delivered: { wood: 2 } } } : f),
    });
    expect(world.sites()[0]?.site?.delivered).toEqual({ wood: 2 });
    expect(world.resources()).toEqual({ wood: 8, stone: 2 });
    expect(world.applyUserEdit({ type: 'removeFeature', x: 8, y: 5 })).toEqual({ ok: true });
    expect(world.resources()).toEqual({ wood: 10, stone: 2 });
  });

  it('has only wood and stone costs, and no food or seed needs', () => {
    const world = World.generate({ seed: 2, villagerCount: 1 });
    expect(world.villagers()[0]?.inventory).toEqual({});
    expect(Object.keys(world.villagers()[0]?.needs ?? {}).sort()).toEqual(['curiosity', 'energy', 'social']);
    for (const entry of world.placeables.all()) expect(Object.keys(entry.cost).every((item) => item === 'wood' || item === 'stone')).toBe(true);
    for (const action of world.describeActions().actions) {
      expect(Object.keys(action.costs ?? {}).every((item) => item === 'wood' || item === 'stone')).toBe(true);
      if (action.id === 'fish') expect(action.requires).toEqual(['room to carry fish']);
      else expect((action.requires ?? []).join(' ')).not.toMatch(/food|seeds|berries|fish/i);
    }
    expect(world.describeActions().actions.map((action) => action.id)).not.toContain('eat');
  });

  it.each(['mine', 'quarry'])('%s keeps producing stone after a save without a rock nearby', (placeable) => {
    const base = sketchWorld(yard);
    const at = { x: 6, y: 4 };
    expect(base.place({ placeable, at, source: 'user' })).toMatchObject({ accepted: true });
    const { mode, ...old } = base.snapshot();
    expect(mode).toBe('creative');
    const world = World.restore(old);
    const target = world.map.featureAt(at.x, at.y);
    expect(target).toMatchObject({ kind: placeable, w: 2, h: 2 });
    for (let load = 0; load < 6; load++) {
      expect(world.submitIntent({ villagerId: 'mia', actionId: 'gather_stone', target: { type: 'feature', featureId: target!.id }, source: 'user' })).toMatchObject({ accepted: true });
      runUntil(world, () => world.villager('mia')?.task === null);
    }
    expect(world.resources().stone).toBe(6);
    expect(world.map.featureAt(at.x, at.y)?.kind).toBe(placeable);
  });

  it('refuses to dig a mine in water', () => {
    const world = World.generate({ seed: 3, villagerCount: 1 });
    const lake = world.landmarks().find((landmark) => landmark.kind === 'lake');
    expect(lake).toBeDefined();
    expect(world.place({ placeable: 'mine', at: lake!.center, source: 'user' })).toMatchObject({ accepted: false, reason: expect.stringMatching(/water/) });
  });

  it('asks for a mine where a site needs stone and there is nowhere to mine', () => {
    const world = sketchWorld({ ...yard, mode: 'survival' });
    const well = world.place({ placeable: 'well', at: { x: 8, y: 5 }, source: 'user' });
    if (!well.accepted) throw new Error(well.reason);
    expect(world.siteStatuses()).toEqual(new Map([[well.siteIds[0], 'needs stone: place a mine']]));
    expect(world.place({ placeable: 'mine', at: { x: 5, y: 1 }, source: 'user' })).toMatchObject({ accepted: true, cost: { wood: 8 } });
    expect(world.siteStatuses().get(well.siteIds[0]!)).toBe('needs stone: waiting for the mine to be built');
  });
});
