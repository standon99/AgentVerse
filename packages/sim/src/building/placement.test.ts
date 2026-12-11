import { describe, expect, it } from 'vitest';
import type { SimEvent } from '../events.js';
import { sketchWorld, type SketchOptions } from '../testing/sketch-world.js';
import { World } from '../world.js';

/**
 * A stream runs down column 8 from a spring at (8,1). The rock at (8,0) closes the way round its
 * source, so the two banks are cut off from each other: water blocks walking.
 */
const RIVER: SketchOptions = {
  rows: ['........o.......', '........S.......', '................', '................', '................', '................', '................', '................'],
  elevation: ['9999999999999999', '9999999989999999', '9999999979999999', '9999999969999999', '9999999959999999', '9999999949999999', '9999999939999999', '9999999929999999'],
  villagers: { mia: [2, 3], otto: [13, 3] },
  mode: 'survival',
};

const FIELD: SketchOptions = {
  rows: ['..............', '..............', '..............', '..............', '..............', '..............', '..............', '..............', '..............', '..............'],
  villagers: { mia: [6, 4], otto: [12, 8] },
  mode: 'survival',
};

describe('placing things: the world works out the tiles', () => {
  it('near: a hut goes on the nearest free spot that fits, as one construction site with its footprint', () => {
    const world = sketchWorld(FIELD);
    const events: SimEvent[] = [];
    world.on((e) => events.push(e));
    const r = world.place({ placeable: 'hut', near: 'mia', source: 'director' });
    expect(r).toMatchObject({ accepted: true, placeable: 'hut', cost: { wood: 6, stone: 2 } });
    if (!r.accepted) return;
    expect(r.tiles).toHaveLength(4);
    const sites = world.sites();
    expect(sites).toHaveLength(1);
    expect(sites[0]).toMatchObject({ kind: 'construction_site', w: 2, h: 2, site: { placeable: 'hut', becomes: { feature: 'hut' }, needs: { wood: 6, stone: 2 } } });
    expect(events.map((e) => e.type)).toContain('placementAccepted');
    // A site is one feature on four tiles: every tile reports the same feature.
    const s = sites[0];
    expect(world.map.featureAt((s?.x ?? 0) + 1, (s?.y ?? 0) + 1)?.id).toBe(s?.id);
  });

  it('at: an exact tile, refused readably when occupied, off the map or protected', () => {
    const world = sketchWorld({ ...FIELD, rows: FIELD.rows.map((r, y) => (y === 2 ? '..T...........' : r)) });
    expect(world.place({ placeable: 'well', at: { x: 2, y: 2 }, source: 'user' })).toMatchObject({ accepted: false, code: 'no_room', reason: expect.stringContaining('tree') });
    expect(world.place({ placeable: 'hut', at: { x: 13, y: 9 }, source: 'user' })).toMatchObject({ accepted: false, reason: expect.stringContaining('off the map') });
    world.applyUserEdit({ type: 'protectZone', id: 'g', label: 'herb garden', rect: { x0: 0, y0: 0, x1: 3, y1: 3 } });
    expect(world.place({ placeable: 'well', at: { x: 1, y: 1 }, source: 'director' })).toMatchObject({ accepted: false, reason: expect.stringContaining('herb garden') });
    expect(world.place({ placeable: 'well', at: { x: 1, y: 1 }, source: 'user' })).toMatchObject({ accepted: true });
  });

  it('rejects unknown kinds, wrong forms, and autonomy, which only builds what others placed', () => {
    const world = sketchWorld(FIELD);
    expect(world.place({ placeable: 'castle', near: 'mia', source: 'director' })).toMatchObject({ accepted: false, code: 'unknown_placeable', reason: expect.stringContaining('hut') });
    expect(world.place({ placeable: 'hut', from: 'mia', to: 'otto', source: 'director' })).toMatchObject({ accepted: false, code: 'bad_request' });
    expect(world.place({ placeable: 'hut', near: 'nowhere', source: 'director' })).toMatchObject({ accepted: false, reason: expect.stringContaining('nowhere') });
    expect(world.place({ placeable: 'hut', near: 'mia', source: 'autonomy' as 'user' })).toMatchObject({ accepted: false });
  });

  it('never puts a building where it would cut the village in two', () => {
    const world = sketchWorld({ rows: ['oooooooo', '........', '........', '.....ooo'], villagers: { mia: [0, 1], otto: [7, 2] } });
    const r = world.place({ placeable: 'hut', at: { x: 3, y: 1 }, source: 'user' });
    expect(r).toMatchObject({ accepted: false, reason: expect.stringContaining('cut off') });
    // Near Mia, the only spot that cuts nobody off is the dead end she stands in; she steps aside.
    const near = world.place({ placeable: 'hut', near: 'mia', source: 'user' });
    expect(near).toMatchObject({ accepted: true, tiles: expect.arrayContaining([{ x: 0, y: 1 }]) });
    world.completeConstructionNow();
    expect(world.villager('mia')?.x).toBe(2);
  });

  it('a farm plot is a rectangle of fertile ground, sized on request', () => {
    const world = sketchWorld(FIELD);
    const r = world.place({ placeable: 'farm_plot', near: 'otto', size: { w: 5, h: 2 }, source: 'director' });
    expect(r).toMatchObject({ accepted: true });
    expect(world.sites()[0]).toMatchObject({ w: 5, h: 2, site: { becomes: { ground: 'tilled_soil' } } });
    expect(world.place({ placeable: 'farm_plot', near: 'otto', size: { w: 12, h: 2 }, source: 'director' })).toMatchObject({ accepted: false, code: 'bad_request' });
    world.completeConstructionNow();
    const s = r.accepted ? r.tiles[0] : undefined;
    expect(world.map.groundAt(s?.x ?? 0, s?.y ?? 0)).toBe('tilled_soil');
  });

  it('preview says what it would build and changes nothing', () => {
    const world = sketchWorld(FIELD);
    const before = JSON.stringify(world.snapshot());
    const p = world.previewPlacement({ placeable: 'road', from: 'mia', to: 'otto', source: 'director' });
    expect(p).toMatchObject({ ok: true, placeable: 'road' });
    if (p.ok) expect(p.tiles.length).toBeGreaterThan(8);
    expect(JSON.stringify(world.snapshot())).toBe(before);
  });
});

describe('siting placements', () => {
  it('steers a nearby signpost to a junction, while exact placement reports advice', () => {
    const world = sketchWorld({
      rows: ['..............', '..............', '..##########..', '.......#......', '.......#......', '.......#......', '..............', '..............', '..............'],
    });
    const at = { x: 7, y: 0 };
    const near = world.previewPlacement({ placeable: 'signpost', near: at, source: 'user' });
    expect(near).toEqual(expect.objectContaining({ ok: true, tiles: [{ x: 7, y: 1 }], advice: [] }));

    const request = { placeable: 'signpost', at, source: 'user' } as const;
    const advice = ['A signpost belongs at a junction or the end of a road.'];
    expect(world.previewPlacement(request)).toMatchObject({ ok: true, tiles: [at], advice });
    expect(world.place(request)).toMatchObject({ accepted: true, tiles: [at], advice });
  });

  describe('signposts do not crowd each other', () => {
    const crowded = 'A signpost should not stand by another signpost.';
    it('goes to another junction or road end when one is within reach', () => {
      // A street along row 2 with a spur south from 7,2: a junction at 7,2 and ends at 2,2, 7,5 and 21,2. The first signpost is by the junction.
      const rows = ['.'.repeat(24), '.'.repeat(24), `..${'#'.repeat(20)}..`, ...Array.from({ length: 3 }, () => `.......#${'.'.repeat(16)}`), '.'.repeat(24)];
      const world = sketchWorld({ rows });
      world.applyUserEdit({ type: 'placeFeature', x: 7, y: 1, kind: 'signpost' });
      // The crowded spots are every one within five tiles of 7,1; 1,1 is beside the end at 2,2 and six tiles away.
      expect(world.previewPlacement({ placeable: 'signpost', near: { x: 7, y: 0 }, source: 'user' }))
        .toEqual(expect.objectContaining({ ok: true, tiles: [{ x: 1, y: 1 }], advice: [] }));
    });

    it('is still placed, with the sentence as advice, when there is nowhere else', () => {
      // A street with an end at each side and a signpost between them: every spot is within five tiles of that signpost.
      const world = sketchWorld({ rows: ['.........', '.........', '.#######.', '.........', '.........'] });
      world.applyUserEdit({ type: 'placeFeature', x: 4, y: 1, kind: 'signpost' });
      const request = { placeable: 'signpost', near: { x: 4, y: 0 }, source: 'user' } as const;
      const preview = world.previewPlacement(request);
      expect(preview).toMatchObject({ ok: true, advice: expect.arrayContaining([crowded]) });
      expect(world.place(request)).toMatchObject({ accepted: true, advice: expect.arrayContaining([crowded]) });
    });
  });

  it('refuses an exact front over water and finds a dry front for a nearby hut', () => {
    const transpose = (rows: readonly string[]): string[] =>
      Array.from({ length: rows[0]?.length ?? 0 }, (_, x) => rows.map((row) => row[x]).join(''));
    const world = sketchWorld({ rows: transpose(RIVER.rows), elevation: transpose(RIVER.elevation ?? []), villagers: { mia: [3, 3] } });
    expect(world.map.waterAt(3, 8)).toBeGreaterThan(0);
    const exact = world.previewPlacement({ placeable: 'hut', at: { x: 3, y: 6 }, source: 'user' });
    expect(exact).toMatchObject({ ok: false, reason: 'A hut needs clear ground in front of its door.' });
    const near = world.previewPlacement({ placeable: 'hut', near: { x: 3, y: 7 }, source: 'user' });
    expect(near).toMatchObject({ ok: true });
    if (near.ok) {
      const first = near.tiles[0];
      expect(first?.y).toBe(5);
    }
  });
});

describe('road routing costs', () => {
  const from = { x: 1, y: 2 };
  const to = { x: 10, y: 2 };
  const request = { placeable: 'road', from, to, source: 'user' } as const;

  it('joins a parallel existing road at both ends and reuses it', () => {
    const world = sketchWorld({ rows: ['............', '............', '............', '############', '............'] });
    expect(world.previewPlacement(request)).toMatchObject({ ok: true, tiles: [from, to] });
  });

  it.each(['............', '.....T......'])('routes straight and deterministically across %s', (row) => {
    const world = sketchWorld({ rows: ['............', '............', row, '............', '............'] });
    const expected = Array.from({ length: 10 }, (_, index) => ({ x: index + 1, y: 2 }));
    expect(world.previewPlacement(request)).toMatchObject({ ok: true, tiles: expected });
    expect(world.previewPlacement(request)).toEqual(world.previewPlacement(request));
    expect(world.place(request)).toMatchObject({ accepted: true, tiles: expected });
    world.completeConstructionNow();
    expect(world.map.featureAt(5, 2)).toBeUndefined();
    expect(world.map.groundAt(5, 2)).toBe('road');
  });
});

describe('bridges and roads', () => {
  it('water blocks walking: across the stream is unreachable until a bridge is built', () => {
    const world = sketchWorld(RIVER);
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'villager', villagerId: 'otto' }, source: 'user' })).toMatchObject({ accepted: false, code: 'unreachable' });
    world.setMode('survival');
    const r = world.place({ placeable: 'bridge', near: 'mia', source: 'user' });
    expect(r).toMatchObject({ accepted: true, cost: { wood: 2 } });
    world.completeConstructionNow();
    const bridge = world.features().find((f) => f.kind === 'bridge');
    expect(bridge?.x).toBe(8);
    // The water still flows under it.
    expect(world.map.waterAt(bridge?.x ?? 0, bridge?.y ?? 0)).toBe(1);
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'villager', villagerId: 'otto' }, source: 'user' })).toMatchObject({ accepted: true });
    world.step(60_000);
    expect(world.villager('mia')?.x).toBeGreaterThan(8);
  });

  it('a road from one bank to the other gets a bridge piece where it crosses, and is faster to walk', () => {
    const world = sketchWorld(RIVER);
    const r = world.place({ placeable: 'road', from: 'mia', to: 'otto', source: 'director' });
    expect(r).toMatchObject({ accepted: true, summary: expect.stringContaining('1 bridge tile') });
    const pieces = world.sites().map((s) => s.site?.placeable);
    expect(pieces.filter((p) => p === 'bridge')).toHaveLength(1);
    expect(pieces.filter((p) => p === 'road').length).toBeGreaterThan(8);
    world.completeConstructionNow();
    let walked = 0;
    world.on((e) => {
      if (e.type === 'movementPlanned') walked = (e.steps.at(-1)?.atMs ?? 0) - e.timeMs;
    });
    world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'villager', villagerId: 'otto' }, source: 'user' });
    // About 10 steps, mostly on road at half cost: well under 10 full steps' time.
    expect(walked).toBeGreaterThan(0);
    expect(walked).toBeLessThan(10 * 450);
  });

  it('refuses a bridge across water wider than a bridge spans', () => {
    const world = World.generate({ seed: 3, villagerCount: 2 });
    const lake = world.landmarks().find((l) => l.kind === 'lake');
    expect(lake).toBeDefined();
    const r = world.place({ placeable: 'bridge', at: lake?.center ?? { x: 0, y: 0 }, source: 'user' });
    expect(r).toMatchObject({ accepted: false, reason: expect.stringMatching(/across, more than a bridge spans|runs off the map/) });
  });

  it('a dam is refused, whoever asks, when the lake would cover a protected zone', () => {
    const valley: SketchOptions = {
      rows: ['...........', '.....S.....', '...........', '...........', '...........', '...........', '...........', '...........', '...........', '...........'],
      elevation: ['99999999999', '99999899999', '99982228999', '99982228999', '99982228999', '99963236999', '99999299999', '99999199999', '99999199999', '99999199999'],
      villagers: { mia: [9, 1] },
    };
    const world = sketchWorld(valley);
    world.applyUserEdit({ type: 'protectZone', id: 'mill', label: 'mill race', rect: { x0: 4, y0: 3, x1: 4, y1: 3 } });
    expect(world.place({ placeable: 'dam', at: { x: 5, y: 5 }, source: 'director' })).toMatchObject({ accepted: false, reason: expect.stringContaining('mill race') });
    expect(world.place({ placeable: 'dam', at: { x: 5, y: 5 }, source: 'user' })).toMatchObject({ accepted: false, reason: expect.stringContaining('mill race') });
  });
});

describe('walls and fences', () => {
  it('around a place: a ring with a gate, so nobody inside is sealed in', () => {
    const world = sketchWorld(FIELD);
    const r = world.place({ placeable: 'wall', around: { x0: 4, y0: 3, x1: 8, y1: 6 }, source: 'director' });
    expect(r).toMatchObject({ accepted: true, cost: { stone: 21 } });
    const pieces = world.sites().map((s) => s.site?.placeable);
    expect(pieces.filter((p) => p === 'gate')).toHaveLength(1);
    expect(pieces.filter((p) => p === 'wall')).toHaveLength(21);
    world.completeConstructionNow();
    // Mia is inside the ring; she can still walk out to Otto through the gate.
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'villager', villagerId: 'otto' }, source: 'user' })).toMatchObject({ accepted: true });
    expect(world.features().filter((f) => f.kind === 'wall')).toHaveLength(21);
  });

  it('along a line that would cut the map: gates are added until everyone can still get through', () => {
    const world = sketchWorld({ ...FIELD, villagers: { mia: [2, 4], otto: [12, 4] } });
    const r = world.place({ placeable: 'fence', from: { x: 7, y: 0 }, to: { x: 7, y: 9 }, source: 'director' });
    expect(r).toMatchObject({ accepted: true, summary: expect.stringContaining('gate') });
    world.completeConstructionNow();
    expect(world.features().filter((f) => f.kind === 'fence').length).toBeGreaterThan(5);
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'go_to', target: { type: 'villager', villagerId: 'otto' }, source: 'user' })).toMatchObject({ accepted: true });
  });

  it('a wall meeting a road becomes a gate there', () => {
    const rows = FIELD.rows.map((r, y) => (y === 5 ? '##############' : r));
    const world = sketchWorld({ ...FIELD, rows });
    world.setMode('survival');
    world.place({ placeable: 'wall', from: { x: 5, y: 0 }, to: { x: 5, y: 9 }, source: 'user' });
    const atRoad = world.sites().find((s) => s.x === 5 && s.y === 5);
    expect(atRoad?.site?.placeable).toBe('gate');
  });

  describe('a ring does not run across a doorstep', () => {
    const clear = '..............';
    const villagers = { mia: [0, 9], otto: [13, 9] } as const;
    /** The hut at 4,2 covers 4,2 to 5,3, so its doorstep is 4,4 and 5,4. */
    const hutWorld = (doorstepRow = clear): World => sketchWorld({ rows: [clear, clear, '....h.........', clear, doorstepRow, clear, clear, clear, clear, clear], villagers });
    const doorstepReason = (point: string): string => `a fence there would run across the doorstep of the hut at ${point}; leave it clear`;

    it('refuses a ring whose south side crosses the hut\'s doorstep', () => {
      // The ring is one tile out from the area: x 2 to 7, y 0 to 4. Its south side is the doorstep row.
      expect(hutWorld().place({ placeable: 'fence', around: { x0: 3, y0: 1, x1: 6, y1: 3 }, source: 'user' }))
        .toMatchObject({ accepted: false, code: 'no_room', reason: doorstepReason('5,4') });
    });

    it('accepts the same ring one row further south', () => {
      expect(hutWorld().place({ placeable: 'fence', around: { x0: 3, y0: 1, x1: 6, y1: 4 }, source: 'user' })).toMatchObject({ accepted: true });
    });

    it('accepts a ring that encloses the hut well clear of its doorstep row', () => {
      expect(hutWorld().place({ placeable: 'wall', around: { x0: 1, y0: 0, x1: 8, y1: 6 }, source: 'user' })).toMatchObject({ accepted: true });
    });

    it('accepts a ring that runs along the doorstep row outside the hut\'s columns', () => {
      expect(hutWorld().place({ placeable: 'fence', around: { x0: 7, y0: 1, x1: 9, y1: 3 }, source: 'user' })).toMatchObject({ accepted: true });
    });

    it('refuses the whole ring even where the doorstep tile would only be a gate', () => {
      // A road crosses the ring at 5,4, which would become a gate there.
      expect(hutWorld('.....#........').place({ placeable: 'fence', around: { x0: 3, y0: 1, x1: 6, y1: 3 }, source: 'user' }))
        .toMatchObject({ accepted: false, code: 'no_room', reason: doorstepReason('5,4') });
    });

    it('does not count a construction site, which has no doorstep yet', () => {
      const world = sketchWorld({ rows: Array.from({ length: 10 }, () => clear), villagers });
      world.setMode('survival');
      expect(world.place({ placeable: 'hut', at: { x: 4, y: 2 }, source: 'user' })).toMatchObject({ accepted: true });
      expect(world.sites()).toHaveLength(1);
      expect(world.place({ placeable: 'fence', around: { x0: 3, y0: 1, x1: 6, y1: 3 }, source: 'user' })).toMatchObject({ accepted: true });
    });
  });

  it('refuses rings that are too long', () => {
    const world = sketchWorld(FIELD);
    expect(world.place({ placeable: 'fence', around: { x0: -20, y0: -20, x1: 40, y1: 40 }, source: 'director' })).toMatchObject({ accepted: false, code: 'too_big' });
  });
});

describe('cancelling', () => {
  it('returns delivered materials to the nearest villagers, and the director cannot cancel the user\'s sites', () => {
    const world = sketchWorld(FIELD);
    const snap = world.snapshot();
    const rich = World.restore({ ...snap, villagers: snap.villagers.map((v) => (v.id === 'mia' ? { ...v, inventory: { wood: 6, stone: 2 } } : v)) });
    rich.setMode('survival');
    const r = rich.place({ placeable: 'hut', near: 'mia', source: 'user' });
    if (!r.accepted) throw new Error(r.reason);
    rich.submitIntent({ villagerId: 'mia', actionId: 'construct', source: 'user' });
    rich.step(20_000);
    expect(rich.sites()[0]?.site?.delivered).toEqual({ wood: 6, stone: 2 });
    expect(rich.villager('mia')?.inventory).toEqual({});
    expect(rich.cancelPlacement(r.placementId, 'director')).toMatchObject({ ok: false });
    expect(rich.cancelPlacement(r.placementId, 'user')).toEqual({ ok: true });
    expect(rich.sites()).toHaveLength(0);
    expect(rich.villager('mia')?.inventory).toEqual({ wood: 6, stone: 2 });
  });
});
