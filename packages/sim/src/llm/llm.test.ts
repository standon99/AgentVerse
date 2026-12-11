import { describe, expect, it } from 'vitest';
import { ActionCatalog } from '../actions/action-catalog.js';
import { DEFAULT_ACTIONS } from '../actions/default-actions.js';
import { createDefaultKinds } from '../world/kinds.js';
import { World } from '../world.js';
import { parseDirectorPlan } from './director-plan.js';
import { MAP_HEADING, renderMapGrid } from './map-grid.js';

describe('describeActions', () => {
  const world = World.generate({ seed: 3, villagerCount: 10 });
  const d = world.describeActions();

  it('lists every public action compactly, with targets, costs and requirements', () => {
    expect(d.actions.map((a) => a.id)).toEqual(DEFAULT_ACTIONS.filter((a) => a.internal !== true && a.notForDirector !== true).map((a) => a.id));
    expect(d.actions.map((a) => a.id)).not.toContain('construct');
    expect(d.actions.find((a) => a.id === 'build_dam')).toMatchObject({ target: 'tile | landmark' });
    expect(d.actions.find((a) => a.id === 'build_dam')?.costs).toBeUndefined();
    expect(d.actions.find((a) => a.id === 'sleep')?.requires).toEqual(['it is night or energy below 30']);
    expect(d.actions.find((a) => a.id === 'chop_tree')?.target).toBe('feature:choppable | tile | landmark | none=nearest');
    // Small enough to send on every call.
    expect(JSON.stringify(d.actions).length).toBeLessThan(7000);
  });

  it('gives a reply schema whose villager, action and target fields enumerate what exists now', () => {
    const items = (d.intentSchema['properties'] as { intents: { items: { properties: Record<string, unknown> } } }).intents.items.properties;
    expect(items['villager']).toEqual({ enum: world.villagers().map((v) => v.id) });
    expect((items['action'] as { enum: string[] }).enum).toContain('build_dam');
    expect((items['action'] as { enum: string[] }).enum).not.toContain('listen');
    const forms = (items['target'] as { anyOf: { properties: Record<string, { enum?: string[] }> }[] }).anyOf;
    expect(forms[0]?.properties['landmark']?.enum).toEqual(world.landmarks().map((l) => l.id));
  });
});

describe('digest', () => {
  it('stays compact for 30 villagers: under 1,200 tokens by a generous estimate', () => {
    const world = World.generate({ seed: 'digest', villagerCount: 30 });
    world.step(10 * 60_000);
    const text = world.digest();
    const mapStart = text.indexOf(`\n${MAP_HEADING}`);
    expect(mapStart / 3.5).toBeLessThan(1200);
    expect(text.slice(mapStart + 1)).toBe(renderMapGrid(world.map));
    expect(text.length).toBeLessThan(1200 * 3.5 + 1 + 3916);
    expect(text).toContain('wild meadow');
    for (const v of world.villagers()) expect(text).toContain(`\n${v.id}@${v.x},${v.y} `);
  });

  it('marks busy villagers, protected zones and recent notable events', () => {
    const world = World.generate({ seed: 3, villagerCount: 4 });
    const [a, b] = world.villagers();
    world.setVillagerBusy(a?.id ?? '', true, 'fixing a bug');
    world.applyUserEdit({ type: 'protectZone', id: 'z', label: 'herb garden', rect: { x0: 0, y0: 0, x1: 2, y1: 2 } });
    world.submitIntent({ villagerId: b?.id ?? '', actionId: 'celebrate', source: 'user' });
    world.step(10_000);
    const text = world.digest();
    expect(text).toContain('BUSY(fixing a bug)');
    expect(text).toContain('herb garden');
    expect(text).toMatch(/Recent: .*celebrated/);
  });
});

describe('parseDirectorPlan', () => {
  it('accepts the schema shape, a bare array, or a JSON string', () => {
    const one = { villager: 'mia', action: 'fish', target: { landmark: 'pond_1' } };
    for (const plan of [{ intents: [one] }, [one], JSON.stringify({ intents: [one] })]) {
      expect(parseDirectorPlan(plan)).toEqual({
        intents: [{ villagerId: 'mia', actionId: 'fish', target: { type: 'landmark', landmarkId: 'pond_1' }, source: 'director' }],
        placements: [],
        errors: [],
      });
    }
    expect(parseDirectorPlan({ nope: 1 }).errors).toHaveLength(1);
  });
});

describe('ActionCatalog', () => {
  it('rejects actions that name rules, items or kinds that do not exist', () => {
    const kinds = createDefaultKinds();
    const base = DEFAULT_ACTIONS.find((a) => a.id === 'rest');
    if (base === undefined) throw new Error('rest missing');
    expect(() => new ActionCatalog(kinds, [{ ...base, effects: [{ op: 'teleport' }] }])).toThrow(/unknown effect "teleport"/);
    expect(() => new ActionCatalog(kinds, [{ ...base, preconditions: [{ check: 'isFull' }] }])).toThrow(/unknown condition/);
    expect(() => new ActionCatalog(kinds, [{ ...base, costs: { gold: 1 } }])).toThrow(/unknown item "gold"/);
    expect(() => new ActionCatalog(kinds, [{ ...base, effects: [{ op: 'placeFeature', params: { kind: 'castle' } }] }])).toThrow(/castle/);
  });

  it('lets a theme add a new action as data, composed from existing rules', () => {
    const kinds = createDefaultKinds();
    const actions = [
      ...DEFAULT_ACTIONS,
      {
        ...(DEFAULT_ACTIONS.find((a) => a.id === 'plant_sapling') ?? DEFAULT_ACTIONS[0]!),
        id: 'plant_flowers',
        title: 'Plant flowers',
        effects: [{ op: 'placeFeature', params: { kind: 'flowers' } }],
        doneText: 'planted flowers at {target}',
      },
    ];
    const world = World.generate({ seed: 3, villagerCount: 2, actions });
    const v = world.villagers()[0];
    expect(world.describeActions().actions.map((a) => a.id)).toContain('plant_flowers');
    expect(world.submitIntent({ villagerId: v?.id ?? '', actionId: 'plant_flowers', source: 'user' })).toMatchObject({ accepted: true });
  });
});

describe('digest of a town', () => {
  it('reports the weather, what is being built and still needed, farms, and the crossings over water; stays compact', () => {
    const world = World.generate({ seed: 3, villagerCount: 30 });
    const a = world.villagers()[0]?.id ?? '';
    const stream = world.landmarks().find((l) => l.kind === 'stream')?.id ?? '';
    world.place({ placeable: 'farm_plot', near: a, source: 'director' });
    world.place({ placeable: 'bridge', near: stream, source: 'director' });
    world.completeConstructionNow();
    world.place({ placeable: 'hut', near: a, source: 'director' });
    world.place({ placeable: 'road', from: a, to: stream, source: 'director' });
    world.setWeather('rain');
    const text = world.digest();
    expect(text).toMatch(/Weather: rain, about \d+ more min \(crops grow 2x, no fires\)/);
    expect(text).toMatch(/Being built \(placement kind@x,y: what it still needs\):\n(.|\n)*hut@\d+,\d+: 6 wood, 2 stone \+ 40s work/);
    expect(text).toMatch(/road@\d+,\d+ \d+ pieces/);
    expect(text).toMatch(/farm_1 [^\n]*12 unsown/);
    expect(text).toMatch(/Crossings over water \(only way across\): bridge@\d+,\d+/);
    // Huts and other multi-tile things are counted once, not per tile.
    world.completeConstructionNow();
    expect(world.digest()).toMatch(/hut 1\b/);
    const finished = world.digest();
    const mapStart = finished.indexOf(`\n${MAP_HEADING}`);
    expect(mapStart).toBeGreaterThan(0);
    expect(mapStart / 3.5).toBeLessThan(1400);
    expect(finished.length).toBeLessThan(1400 * 3.5 + 1 + 3916);
  });
});
