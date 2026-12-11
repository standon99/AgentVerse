import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../events.js';
import { runUntil, sketchWorld, type SketchOptions } from '../testing/sketch-world.js';
import { World } from '../world.js';
import type { CustomKindDefinition } from './placeables.js';

const FIELD: SketchOptions = { rows: Array.from({ length: 12 }, () => '.'.repeat(16)), villagers: { mia: [2, 2], otto: [12, 9] } };

const TOWER: CustomKindDefinition = {
  id: 'custom:castle_tower',
  title: 'Castle tower',
  description: 'A tall stone tower; a landmark for the village.',
  category: 'housing',
  footprint: { w: 3, h: 3 },
  blocksMovement: true,
  build: { instant: false, cost: { stone: 3 }, workSeconds: 30 },
  tags: ['shelter', 'tower'],
};

const FLAG: CustomKindDefinition = {
  id: 'custom:flag',
  title: 'Flag',
  description: 'A bright flag on a pole.',
  category: 'decoration',
  footprint: { w: 1, h: 1 },
  blocksMovement: false,
  build: { instant: true },
};

describe('custom placeable kinds', () => {
  it('validates definitions and names every problem', () => {
    const world = sketchWorld(FIELD);
    const bad = world.registerCustomKind({
      ...TOWER,
      id: 'castle',
      title: '',
      footprint: { w: 9, h: 1 },
      category: 'castles' as 'housing',
      build: { instant: false, cost: { gold: 1 }, workSeconds: 0 },
      tags: ['site'],
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      for (const bit of ['custom:name', 'title', 'footprint', 'category', 'gold', 'work', 'reserved']) expect(bad.reason).toContain(bit);
    }
    expect(world.registerCustomKind(TOWER)).toEqual({ ok: true });
  });

  it('is placed like any stock kind: built by villagers, or instant; listed for the orchestrator', () => {
    const world = sketchWorld({ ...FIELD, mode: 'survival' });
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    world.registerCustomKind(TOWER);
    world.registerCustomKind(FLAG);
    expect(events.filter((e) => e.type === 'customKindChanged').map((e) => e.type === 'customKindChanged' && e.change)).toEqual(['registered', 'registered']);
    const tower = world.place({ placeable: 'custom:castle_tower', near: 'otto', source: 'director' });
    expect(tower).toMatchObject({ accepted: true, cost: { stone: 3 } });
    expect(world.sites()[0]).toMatchObject({ w: 3, h: 3, site: { becomes: { feature: 'custom:castle_tower' } } });
    const flag = world.place({ placeable: 'custom:flag', at: { x: 5, y: 5 }, source: 'user' });
    expect(flag).toMatchObject({ accepted: true, siteIds: [] });
    expect(world.map.featureAt(5, 5)?.kind).toBe('custom:flag');
    world.completeConstructionNow();
    expect(world.features().find((f) => f.kind === 'custom:castle_tower')).toMatchObject({ w: 3, h: 3 });
    const d = world.describePlaceables();
    expect(d.placeables.find((p) => p.id === 'custom:castle_tower')).toMatchObject({ custom: true, size: '3x3', cost: { stone: 3 }, workSeconds: 30 });
    expect(d.placeables.find((p) => p.id === 'custom:flag')).toMatchObject({ instant: true });
    // Its tags work with stock actions: a tower is shelter in a storm.
    world.setWeather('storm');
    runUntil(world, () => world.villager('otto')?.task?.phase === 'performing');
    expect(world.villager('otto')?.task?.actionId).toBe('shelter');
  });

  it('moves and is removed like any feature', () => {
    const world = sketchWorld(FIELD);
    world.registerCustomKind(TOWER);
    world.applyUserEdit({ type: 'placeFeature', x: 6, y: 6, kind: 'custom:castle_tower' });
    expect(world.applyUserEdit({ type: 'moveFeature', from: { x: 8, y: 8 }, to: { x: 9, y: 1 } })).toEqual({ ok: true });
    expect(world.map.featureAt(11, 3)?.kind).toBe('custom:castle_tower');
    expect(world.applyUserEdit({ type: 'removeFeature', x: 10, y: 2 })).toEqual({ ok: true });
    expect(world.features()).toHaveLength(0);
  });

  it('updates in place when every one still fits, and refuses when one would not', () => {
    const world = sketchWorld(FIELD);
    world.registerCustomKind(TOWER);
    world.applyUserEdit({ type: 'placeFeature', x: 0, y: 6, kind: 'custom:castle_tower' });
    world.applyUserEdit({ type: 'placeFeature', x: 4, y: 6, kind: 'rock' });
    expect(world.registerCustomKind({ ...TOWER, footprint: { w: 2, h: 2 }, title: 'Watchtower' })).toEqual({ ok: true });
    expect(world.features().find((f) => f.kind === 'custom:castle_tower')).toMatchObject({ w: 2, h: 2 });
    expect(world.kinds.features.get('custom:castle_tower')?.label).toBe('Watchtower');
    expect(world.registerCustomKind({ ...TOWER, footprint: { w: 5, h: 2 } })).toMatchObject({ ok: false, reason: expect.stringContaining('no longer fit') });
    expect(world.features().find((f) => f.kind === 'custom:castle_tower')).toMatchObject({ w: 2, h: 2 });
  });

  it('unregistering is refused while any exist, unless asked to remove them', () => {
    const world = sketchWorld(FIELD);
    world.registerCustomKind(FLAG);
    world.place({ placeable: 'custom:flag', at: { x: 5, y: 5 }, source: 'user' });
    expect(world.unregisterCustomKind('custom:flag')).toMatchObject({ ok: false, reason: expect.stringContaining('1 of them') });
    expect(world.unregisterCustomKind('custom:flag', { removeExisting: true })).toEqual({ ok: true });
    expect(world.features()).toHaveLength(0);
    expect(world.describePlaceables().placeables.some((p) => p.id === 'custom:flag')).toBe(false);
    expect(world.place({ placeable: 'custom:flag', at: { x: 5, y: 5 }, source: 'user' })).toMatchObject({ accepted: false, code: 'unknown_placeable' });
  });

  it('survives a snapshot round trip as data; a missing definition becomes an inert placeholder, reported', () => {
    const world = sketchWorld(FIELD);
    world.registerCustomKind(TOWER);
    world.applyUserEdit({ type: 'placeFeature', x: 6, y: 6, kind: 'custom:castle_tower' });
    const json = JSON.parse(JSON.stringify(world.snapshot())) as { customKinds: unknown[] };
    const restored = World.restore(json);
    expect(restored.customKinds()).toEqual([TOWER]);
    expect(restored.features()[0]).toMatchObject({ kind: 'custom:castle_tower', w: 3, h: 3 });
    expect(restored.restoreReport()).toEqual([]);
    const orphan = World.restore({ ...json, customKinds: [] });
    expect(orphan.features()[0]).toMatchObject({ kind: 'placeholder', w: 3, h: 3 });
    expect(orphan.restoreReport()[0]).toContain('custom:castle_tower');
    expect(orphan.applyUserEdit({ type: 'removeFeature', x: 7, y: 7 })).toEqual({ ok: true });
  });

  it('keeps the orchestrator\'s list bounded: most recently used first, and says how many more exist', () => {
    const world = sketchWorld(FIELD);
    for (let i = 0; i < 12; i++) world.registerCustomKind({ ...FLAG, id: `custom:flag_${String(i).padStart(2, '0')}`, title: `Flag ${i}` });
    world.place({ placeable: 'custom:flag_11', at: { x: 1, y: 1 }, source: 'user' });
    world.step(1000);
    world.place({ placeable: 'custom:flag_07', at: { x: 3, y: 1 }, source: 'user' });
    const d = world.describePlaceables();
    const customs = d.placeables.filter((p) => p.custom === true).map((p) => p.id);
    expect(customs).toHaveLength(8);
    expect(customs.slice(0, 2)).toEqual(['custom:flag_07', 'custom:flag_11']);
    expect(d.moreCustom).toBe(4);
    expect(JSON.stringify(d.placementSchema)).not.toContain('custom:flag_10');
  });
});
