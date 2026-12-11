import { describe, expect, it } from 'vitest';
import { sketchWorld, type SketchOptions } from '../testing/sketch-world.js';

/**
 * A stream runs east along row 3 from a spring at (1,3); the rock at (0,3) shuts the way round
 * the source, so north and south of it are cut off from each other until something crosses.
 */
const STREAM: SketchOptions = {
  rows: ['............', '............', '............', 'oS..........', '............', '............', '............', '............'],
  elevation: ['999999999999', '999999999999', '999999999999', '987654321000', '999999999999', '999999999999', '999999999999', '999999999999'],
  villagers: { mia: [3, 1], otto: [3, 6] },
  mode: 'survival',
};

describe('a bridge or dam needs water to stand on', () => {
  it('refuses a bridge on dry ground, readably, for both place and preview, and builds nothing', () => {
    const world = sketchWorld(STREAM);
    const before = JSON.stringify(world.snapshot());
    const request = { placeable: 'bridge', at: { x: 5, y: 5 }, source: 'user' } as const;
    const reason = 'There is no water at 5,5 for a bridge to cross.';
    expect(world.previewPlacement(request)).toEqual({ ok: false, code: 'no_room', reason });
    expect(world.place(request)).toEqual({ accepted: false, code: 'no_room', reason });
    expect(world.sites()).toEqual([]);
    expect(JSON.stringify(world.snapshot())).toBe(before);
  });

  it('refuses a dam on dry ground the same way, and still dams real water', () => {
    // A level stretch just above the dam can fill to the new spillway.
    const elevation = STREAM.elevation!.map((row, y) => y === 3 ? '987644321000' : row);
    const world = sketchWorld({ ...STREAM, elevation });
    const dry = { placeable: 'dam', at: { x: 5, y: 5 }, source: 'director' } as const;
    expect(world.previewPlacement(dry)).toMatchObject({ ok: false, reason: 'There is no water at 5,5 for a dam to cross.' });
    expect(world.place(dry)).toMatchObject({ accepted: false, reason: 'There is no water at 5,5 for a dam to cross.' });
    expect(world.sites()).toEqual([]);
    expect(world.place({ placeable: 'dam', at: { x: 5, y: 3 }, source: 'director' })).toMatchObject({ accepted: true });
    expect(world.place({ placeable: 'bridge', at: { x: 7, y: 3 }, source: 'director' })).toMatchObject({ accepted: true, tiles: [{ x: 7, y: 3 }] });
  });

  it('a bridge "near" dry ground still finds the water; one with no water near says so', () => {
    const world = sketchWorld(STREAM);
    expect(world.place({ placeable: 'bridge', near: 'mia', source: 'user' })).toMatchObject({ accepted: true });
    const dryWorld = sketchWorld({ rows: ['........', '........', '........', '........'], villagers: { mia: [2, 2] } });
    expect(dryWorld.place({ placeable: 'bridge', near: 'mia', source: 'user' })).toMatchObject({ accepted: false, code: 'no_room', reason: expect.stringContaining('no water') });
  });

  it('a rowboat floats on two tiles of water and nowhere else', () => {
    const world = sketchWorld({ ...STREAM, mode: 'survival' });
    expect(world.place({ placeable: 'rowboat', at: { x: 5, y: 5 }, source: 'user' })).toMatchObject({ accepted: false, reason: 'There is no water at 5,5 for a rowboat to float on.' });
    // Half on the bank is no good either.
    expect(world.place({ placeable: 'rowboat', at: { x: 11, y: 4 }, source: 'user' })).toMatchObject({ accepted: false });
    const r = world.place({ placeable: 'rowboat', at: { x: 5, y: 3 }, source: 'user' });
    expect(r).toMatchObject({ accepted: true, tiles: [{ x: 5, y: 3 }, { x: 6, y: 3 }], cost: { wood: 4 } });
    world.completeConstructionNow();
    expect(world.features().find((f) => f.kind === 'rowboat')).toMatchObject({ x: 5, y: 3, w: 2, h: 1 });
    // It does not hold the water back: the stream still runs under and past it.
    expect(world.map.waterAt(5, 3)).toBe(1);
    expect(world.map.waterAt(8, 3)).toBe(1);
    // By hand in Creative, too: only on water.
    world.setMode('creative');
    expect(world.previewUserEdit({ type: 'placeFeature', x: 2, y: 5, kind: 'rowboat' })).toMatchObject({ ok: false, reason: expect.stringContaining('only be put on water') });
  });
});

describe('a placement preview shows the pieces that will really be built', () => {
  it('a road across water lists its bridge tiles, in the order the sites are made', () => {
    const world = sketchWorld(STREAM);
    const request = { placeable: 'road', from: 'mia', to: 'otto', source: 'director' } as const;
    const preview = world.previewPlacement(request);
    if (!preview.ok) throw new Error(preview.reason);
    expect(preview.tileKinds).toHaveLength(preview.tiles.length);
    expect(preview.tileKinds.filter((k) => k === 'bridge')).toHaveLength(1);
    const bridgeAt = preview.tiles[preview.tileKinds.indexOf('bridge')];
    expect(world.map.waterAt(bridgeAt?.x ?? 0, bridgeAt?.y ?? 0)).toBeGreaterThan(0);
    expect(preview.tileKinds.filter((k) => k === 'road').length).toBe(preview.tiles.length - 1);
    const placed = world.place(request);
    if (!placed.accepted) throw new Error(placed.reason);
    const sites = placed.siteIds.map((id) => world.sites().find((s) => s.id === id));
    expect(sites.map((s) => s?.site?.placeable)).toEqual(preview.tileKinds);
    expect(sites.map((s) => ({ x: s?.x, y: s?.y }))).toEqual(preview.tiles);
  });

  it('a wall run shows where its gate goes', () => {
    const rows = ['............', '............', '............', '............', '............', '............'];
    // A road crosses the wall's line, so the wall meets it with a gate.
    const world = sketchWorld({ rows: rows.map((r, y) => (y === 3 ? '######......' : r)), villagers: { mia: [1, 1], otto: [1, 5] } });
    const preview = world.previewPlacement({ placeable: 'wall', from: { x: 3, y: 0 }, to: { x: 3, y: 5 }, source: 'director' });
    if (!preview.ok) throw new Error(preview.reason);
    const gateAt = preview.tileKinds.indexOf('gate');
    expect(gateAt).toBeGreaterThanOrEqual(0);
    expect(preview.tiles[gateAt]).toEqual({ x: 3, y: 3 });
    expect(preview.tileKinds.filter((k) => k === 'wall').length).toBe(preview.tiles.length - 1);
  });

  it('a building shows its own kind on every tile of its footprint', () => {
    const world = sketchWorld({ rows: ['........', '........', '........', '........'], villagers: { mia: [0, 0] } });
    const preview = world.previewPlacement({ placeable: 'tavern', at: { x: 3, y: 0 }, source: 'user' });
    if (!preview.ok) throw new Error(preview.reason);
    expect(preview.tileKinds).toEqual(Array(9).fill('tavern'));
  });
});
