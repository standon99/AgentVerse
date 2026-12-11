import { describe, expect, it } from 'vitest';
import type { GameMode, PlaceableCatalogue, TilePoint, WorldUpdate } from '@agentverse/protocol';
import { TileGrid, World } from '@agentverse/sim';
import { InMemoryDocumentStore, type Scheduler } from '../ports.js';
import { EditorService, NATURE_KINDS, UNDO_LIMIT } from './editor-service.js';
import { WorldService } from './world-service.js';

/** A scheduler that never fires: the tests move the world only through the editor. */
const idle: Scheduler = { schedule: () => () => undefined };

/**
 * A new world starts in survival; these tests run in creative (placements stand at once, nature
 * and ground can be changed by hand) unless they ask for survival, where placements are sites.
 */
async function setup(mode: GameMode = 'creative'): Promise<{ service: WorldService; editor: EditorService; world: World; updates: WorldUpdate[] }> {
  const service = new WorldService({ store: new InMemoryDocumentStore(), scheduler: idle, now: () => 1_000_000, newSeed: () => 3, reportError: () => undefined, log: () => undefined,
    prepare: () => World.generate({ seed: 3, width: 64, height: 40 }),
  });
  await service.start();
  service.world.setMode(mode);
  const editor = new EditorService(service);
  const updates: WorldUpdate[] = [];
  service.onUpdate((u) => updates.push(u));
  return { service, editor, world: service.world, updates };
}

/** The first top-left tile where a w by h area is dry, empty, fertile and not too close to the map edge. */
function freeSpot(world: World, w: number, h: number, skip = 0): TilePoint {
  const map = world.map;
  const taken = new Set<string>();
  let skipped = 0;
  for (let y = 2; y < map.height - h - 2; y++) {
    for (let x = 2; x < map.width - w - 2; x++) {
      let free = true;
      for (let dy = -1; dy <= h && free; dy++) {
        for (let dx = -1; dx <= w && free; dx++) {
          free = !map.featureAt(x + dx, y + dy) && map.waterAt(x + dx, y + dy) === 0 && ['grass', 'meadow', 'dirt'].includes(map.groundAt(x + dx, y + dy)) && !taken.has(`${x + dx},${y + dy}`);
        }
      }
      if (free && skipped++ >= skip) return { x, y };
    }
  }
  throw new Error('No free spot in the test world');
}

describe('the placeable catalogue', () => {
  it('lists stock things, nature, and custom kinds, and says how each is placed', async () => {
    const { editor } = await setup();
    const { placeables } = editor.catalogue();
    const byId = new Map(placeables.map((p) => [p.id, p]));
    expect(byId.get('hut')).toMatchObject({ category: 'housing', footprint: { w: 2, h: 2 }, modes: ['single'], natural: false, custom: false });
    expect(byId.get('road')).toMatchObject({ feature: null, ground: 'road', modes: ['line'] });
    expect(byId.get('wall')?.modes).toEqual(['line', 'perimeter']);
    expect(byId.get('farm_plot')?.modes).toEqual(['rectangle']);
    expect(byId.get('bridge')?.modes).toEqual(['water']);
    expect(byId.get('dam')?.modes).toEqual(['line']);
    expect(byId.get('great_dam')?.modes).toEqual(['line']);
    expect(byId.get('hut')?.cost).toEqual({ wood: 6, stone: 2 });
    for (const id of NATURE_KINDS) expect(byId.get(id)).toMatchObject({ category: 'nature', natural: true, modes: ['single'] });
  });

  it('offers the mine, at its wood-only cost, and no longer the quarry', async () => {
    const { editor, world } = await setup();
    const ids = editor.catalogue().placeables.map((p) => p.id);
    expect(ids).toContain('mine');
    expect(ids).not.toContain('quarry');
    expect(editor.catalogue().placeables.find((p) => p.id === 'mine')).toMatchObject({ footprint: { w: 2, h: 2 }, cost: { wood: 8 } });
    // The simulation still knows the quarry, for old saves and the director.
    expect(world.placeables.get('quarry')).toBeDefined();
  });

  it('pushes the catalogue when custom kinds are registered and removed', async () => {
    const { editor, world } = await setup();
    const seen: PlaceableCatalogue[] = [];
    editor.onPlaceablesChanged((c) => seen.push(c));
    const result = world.registerCustomKind({
      id: 'custom:flag',
      title: 'Flag',
      description: 'A flag on a pole.',
      category: 'decoration',
      footprint: { w: 1, h: 1 },
      blocksMovement: false,
      build: { instant: true },
    });
    expect(result.ok).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.placeables.find((p) => p.id === 'custom:flag')).toMatchObject({ custom: true, instantOnly: true, category: 'decoration' });
    world.unregisterCustomKind('custom:flag');
    expect(seen).toHaveLength(2);
    expect(seen[1]?.placeables.some((p) => p.id === 'custom:flag')).toBe(false);
  });
});

describe('placing', () => {
  it('previews a hut with its tiles and cost, and says why a spot is refused', async () => {
    const { editor, world } = await setup('survival');
    const at = freeSpot(world, 2, 2);
    const ok = editor.preview({ placeable: 'hut', at });
    expect(ok).toMatchObject({ ok: true, cost: { wood: 6, stone: 2 }, workSeconds: 40 });
    expect(ok.ok && ok.tiles).toHaveLength(4);
    const water = world.map.waterAt(0, 0) > 0 ? { x: 0, y: 0 } : findWater(world);
    const refused = editor.preview({ placeable: 'hut', at: water });
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.reason).toMatch(/under water/);
    expect(editor.preview({ placeable: 'hut' })).toEqual({ ok: false, reason: 'Say where to put it.' });
  });

  it('builds at once, and sends the change to the view straight away', async () => {
    const { editor, world, updates } = await setup();
    const at = freeSpot(world, 2, 2);
    const reply = editor.place({ placeable: 'hut', at });
    expect(reply).toMatchObject({ ok: true, placementId: null });
    expect(world.map.featureAt(at.x, at.y)).toMatchObject({ kind: 'hut' });
    expect(world.sites()).toHaveLength(0);
    expect(updates.some((u) => u.changes.some((c) => c.type === 'feature' && c.feature?.kind === 'hut'))).toBe(true);
  });

  it('in creative a preview is free and at once', async () => {
    const { editor, world } = await setup();
    const ok = editor.preview({ placeable: 'hut', at: freeSpot(world, 2, 2) });
    expect(ok).toMatchObject({ ok: true, cost: {}, workSeconds: 0, summary: expect.stringMatching(/appears at once[.]$/) as unknown as string });
  });

  it('in survival makes a construction site for villagers to build; switching to creative finishes it at once', async () => {
    const { editor, world } = await setup('survival');
    const at = freeSpot(world, 2, 2);
    const reply = editor.place({ placeable: 'hut', at });
    expect(reply.ok && reply.placementId).toBeTruthy();
    expect(reply.ok && reply.summary).toMatch(/^Placed /);
    expect(world.sites()).toHaveLength(1);
    expect(world.map.featureAt(at.x, at.y)?.kind).toBe('construction_site');
    const placementId = reply.ok ? (reply.placementId ?? undefined) : undefined;
    expect(editor.finishNow(placementId)).toMatchObject({ ok: false, reason: expect.stringMatching(/switch to Creative/) as unknown as string });
    expect(world.sites()).toHaveLength(1);
    world.setMode('creative');
    expect(world.sites()).toHaveLength(0);
    expect(world.map.featureAt(at.x, at.y)?.kind).toBe('hut');
    expect(editor.finishNow()).toEqual({ ok: false, reason: 'There is nothing being built.' });
  });

  it('undoes a build that villagers had finished by removing the finished thing', async () => {
    const { editor, world } = await setup('survival');
    const at = freeSpot(world, 2, 2);
    editor.place({ placeable: 'hut', at });
    world.completeConstructionNow();
    expect(world.map.featureAt(at.x, at.y)?.kind).toBe('hut');
    expect(editor.undo()).toMatchObject({ ok: true });
    expect(world.map.featureAt(at.x, at.y)).toBeUndefined();
    expect(world.sites()).toHaveLength(0);
  });

  it('undoes a build still going on by cancelling its sites', async () => {
    const { editor, world } = await setup('survival');
    const at = freeSpot(world, 2, 2);
    editor.place({ placeable: 'hut', at });
    expect(world.sites()).toHaveLength(1);
    expect(editor.undo()).toMatchObject({ ok: true });
    expect(world.sites()).toHaveLength(0);
    expect(world.map.featureAt(at.x, at.y)).toBeUndefined();
  });

  it('puts back what a placement had to clear to make room', async () => {
    const { editor, world } = await setup();
    const at = freeSpot(world, 2, 2);
    editor.placeNatural('flowers', { x: at.x + 1, y: at.y + 1 });
    expect(editor.place({ placeable: 'hut', at }).ok).toBe(true);
    expect(world.map.featureAt(at.x + 1, at.y + 1)?.kind).toBe('hut');
    expect(editor.undo()).toMatchObject({ ok: true });
    expect(world.map.featureAt(at.x + 1, at.y + 1)?.kind).toBe('flowers');
  });

  it('cancels a placement and says that cancelling cannot be undone', async () => {
    const { editor, world } = await setup('survival');
    const at = freeSpot(world, 2, 2);
    const reply = editor.place({ placeable: 'hut', at });
    const id = reply.ok ? reply.placementId : null;
    expect(editor.cancelPlacement(id ?? '')).toMatchObject({ ok: true });
    expect(world.sites()).toHaveLength(0);
    const undone = editor.undo();
    expect(undone.ok).toBe(false);
    expect(!undone.ok && undone.reason).toMatch(/cannot be brought back/);
    expect(editor.cancelPlacement('nope')).toMatchObject({ ok: false });
  });

  it('draws a road between two tiles as ground, and undoes it by giving the ground back', async () => {
    const { editor, world } = await setup();
    const a = freeSpot(world, 6, 1);
    const from = { x: a.x, y: a.y };
    const to = { x: a.x + 5, y: a.y };
    const before = [0, 1, 2, 3, 4, 5].map((dx) => world.map.groundAt(from.x + dx, from.y));
    const preview = editor.preview({ placeable: 'road', from, to });
    expect(preview.ok && preview.tiles.length).toBeGreaterThanOrEqual(6);
    expect(editor.place({ placeable: 'road', from, to }).ok).toBe(true);
    expect(world.map.groundAt(from.x + 2, from.y)).toBe('road');
    const undone = editor.undo();
    expect(undone.ok).toBe(true);
    expect([0, 1, 2, 3, 4, 5].map((dx) => world.map.groundAt(from.x + dx, from.y))).toEqual(before);
  });

  it('a press and release on one tile draws a one-tile wall, road or fence', async () => {
    const { editor, world } = await setup();
    for (const [i, placeable] of ['wall', 'road', 'fence'].entries()) {
      const at = freeSpot(world, 1, 1, i * 12);
      const request = { placeable, from: at, to: at };
      expect(editor.preview(request)).toMatchObject({ ok: true, tiles: [at] });
      expect(editor.place(request).ok).toBe(true);
    }
  });

  it('lays a freehand run as one undo step, skipping tiles that cannot take the piece', async () => {
    const { editor, world } = await setup();
    const a = freeSpot(world, 6, 3);
    const hut = { x: a.x + 2, y: a.y };
    expect(editor.place({ placeable: 'hut', at: hut }).ok).toBe(true);
    const line = [0, 1, 2, 3, 4].map((dx) => ({ x: a.x + dx, y: a.y }));
    // The hut's footprint covers a.x+2 and a.x+3 on this row (a 2 by 2 hut).
    const reply = editor.place({ placeable: 'fence', along: line });
    expect(reply).toMatchObject({ ok: true, summary: 'Placed 3 tiles and skipped 2.' });
    expect(world.map.featureAt(a.x, a.y)?.kind).toBe('fence');
    expect(world.map.featureAt(a.x + 1, a.y)?.kind).toBe('fence');
    expect(world.map.featureAt(a.x + 4, a.y)?.kind).toBe('fence');
    expect(world.map.featureAt(a.x + 2, a.y)?.kind).toBe('hut');
    expect(editor.undo()).toMatchObject({ ok: true, summary: expect.stringContaining('fence you laid') });
    expect(world.map.featureAt(a.x, a.y)).toBeUndefined();
    expect(world.map.featureAt(a.x + 1, a.y)).toBeUndefined();
    expect(world.map.featureAt(a.x + 4, a.y)).toBeUndefined();
    expect(world.map.featureAt(hut.x, hut.y)?.kind).toBe('hut');
    expect(editor.undo()).toMatchObject({ ok: true });
    expect(world.map.featureAt(hut.x, hut.y)).toBeUndefined();
  });

  it('joins a freehand fence to a fence already there, and turns a wall on a road into a gate', async () => {
    const { editor, world } = await setup();
    const a = freeSpot(world, 4, 1);
    expect(editor.place({ placeable: 'fence', along: [{ x: a.x, y: a.y }] }).ok).toBe(true);
    expect(editor.place({ placeable: 'fence', along: [{ x: a.x + 1, y: a.y }, { x: a.x + 2, y: a.y }] }).ok).toBe(true);
    expect([0, 1, 2].map((dx) => world.map.featureAt(a.x + dx, a.y)?.kind)).toEqual(['fence', 'fence', 'fence']);
    const road = freeSpot(world, 1, 1, 8);
    expect(editor.place({ placeable: 'road', from: road, to: road }).ok).toBe(true);
    expect(editor.place({ placeable: 'wall', along: [road] })).toMatchObject({ ok: true, summary: 'Placed 1 tile and skipped 0.' });
    expect(world.map.featureAt(road.x, road.y)?.kind).toBe('gate');
  });

  it('refuses a freehand run when every tile is taken', async () => {
    const { editor, world } = await setup();
    const at = freeSpot(world, 1, 1);
    expect(editor.place({ placeable: 'wall', along: [at] }).ok).toBe(true);
    const again = editor.place({ placeable: 'wall', along: [at] });
    expect(again.ok).toBe(false);
    expect(editor.undo()).toMatchObject({ ok: true });
    expect(world.map.featureAt(at.x, at.y)).toBeUndefined();
  });

  it('previews a freehand run with per-tile states and the cost of the tiles that would be laid', async () => {
    const { editor, world } = await setup();
    const a = freeSpot(world, 6, 3);
    expect(editor.place({ placeable: 'hut', at: { x: a.x + 2, y: a.y } }).ok).toBe(true);
    const line = [0, 1, 2, 3, 4].map((dx) => ({ x: a.x + dx, y: a.y }));
    const preview = editor.preview({ placeable: 'fence', along: line });
    expect(preview).toMatchObject({
      ok: true,
      tiles: line,
      tileStates: ['allowed', 'allowed', 'refused', 'refused', 'allowed'],
      summary: 'Placed 3 tiles and skipped 2.',
    });
    expect(editor.undo().ok).toBe(true);
  });

  it('rings an area with a fence', async () => {
    const { editor, world } = await setup();
    const a = freeSpot(world, 7, 6);
    const around = { x0: a.x, y0: a.y, x1: a.x + 4, y1: a.y + 3 };
    expect(editor.place({ placeable: 'fence', around }).ok).toBe(true);
    // The ring stands one tile outside the area, so the area itself stays free.
    expect(world.map.featureAt(a.x - 1, a.y - 1)?.kind).toBe('fence');
    expect(editor.undo()).toMatchObject({ ok: true });
    expect(world.map.featureAt(a.x - 1, a.y - 1)).toBeUndefined();
  });

  it('puts a farm plot down at a size', async () => {
    const { editor, world } = await setup();
    const at = freeSpot(world, 5, 4);
    const reply = editor.place({ placeable: 'farm_plot', at, size: { w: 5, h: 4 } });
    expect(reply.ok).toBe(true);
    expect(world.map.groundAt(at.x + 4, at.y + 3)).toBe('tilled_soil');
    expect(editor.undo().ok).toBe(true);
    expect(world.map.groundAt(at.x + 4, at.y + 3)).not.toBe('tilled_soil');
  });

  it('previews a bridge across the water it would span, and builds it', async () => {
    const { editor, world } = await setup();
    let spanned: { at: TilePoint; tiles: TilePoint[] } | undefined;
    for (let y = 0; y < world.map.height && !spanned; y++) {
      for (let x = 0; x < world.map.width && !spanned; x++) {
        if (world.map.waterAt(x, y) === 0) continue;
        const preview = editor.preview({ placeable: 'bridge', at: { x, y } });
        if (preview.ok) spanned = { at: { x, y }, tiles: [...preview.tiles] };
      }
    }
    expect(spanned).toBeDefined();
    if (!spanned) return;
    expect(spanned.tiles.length).toBeGreaterThanOrEqual(1);
    expect(editor.place({ placeable: 'bridge', at: spanned.at }).ok).toBe(true);
    for (const t of spanned.tiles) expect(world.map.featureAt(t.x, t.y)?.kind).toBe('bridge');
    expect(editor.undo()).toMatchObject({ ok: true });
    for (const t of spanned.tiles) expect(world.map.featureAt(t.x, t.y)).toBeUndefined();
    // Dry land is no place for one, and the simulation says so.
    const land = freeSpot(world, 1, 1);
    const refused = editor.preview({ placeable: 'bridge', at: land });
    expect(refused).toEqual({ ok: false, reason: expect.stringMatching(/^There is no water at [0-9]+,[0-9]+ for a bridge to cross[.]$/) });
    expect(editor.place({ placeable: 'bridge', at: land }).ok).toBe(false);
  });

  it('places a custom thing, built at once whatever the mode', async () => {
    const { editor, world } = await setup('survival');
    world.registerCustomKind({ id: 'custom:flag', title: 'Flag', description: 'A flag.', category: 'decoration', footprint: { w: 1, h: 1 }, blocksMovement: false, build: { instant: true } });
    const at = freeSpot(world, 1, 1);
    expect(editor.place({ placeable: 'custom:flag', at }).ok).toBe(true);
    expect(world.map.featureAt(at.x, at.y)?.kind).toBe('custom:flag');
  });

  it('puts natural things straight onto a free tile and refuses an occupied one', async () => {
    const { editor, world } = await setup();
    const at = freeSpot(world, 1, 1);
    expect(editor.preview({ placeable: 'rock', at })).toMatchObject({ ok: true, tiles: [at] });
    expect(editor.placeNatural('rock', at, 17)).toMatchObject({ ok: true });
    expect(world.map.featureAt(at.x, at.y)).toMatchObject({ kind: 'rock', variant: 17 });
    expect(editor.placeNatural('tree', at, -1)).toMatchObject({ ok: false });
    expect(world.map.featureAt(at.x, at.y)).toMatchObject({ kind: 'rock', variant: 17 });
    // The simulation's own rule: the user's hand wins over what stands there, but not over water.
    const wet = { x: 0, y: 0 };
    for (let y = 0; y < world.map.height; y++) for (let x = 0; x < world.map.width; x++) if (world.map.waterAt(x, y) > 0) Object.assign(wet, { x, y });
    const refused = editor.preview({ placeable: 'tree', at: wet });
    const dry = world.previewUserEdit({ type: 'placeFeature', x: wet.x, y: wet.y, kind: 'tree' });
    expect(refused).toEqual(dry.ok ? expect.objectContaining({ ok: true }) : { ok: false, reason: expect.stringMatching(/cannot stand in water/) });
    expect(editor.placeNatural('tree', wet).ok).toBe(dry.ok);
    expect(editor.placeNatural('hut', at)).toMatchObject({ ok: false });
  });
});

describe('advice about trees', () => {
  /** A free patch with a one-tile road at its fifth row; returns the road tile. */
  async function withRoad(): Promise<{ editor: EditorService; world: World; road: TilePoint }> {
    const { editor, world } = await setup();
    const patch = freeSpot(world, 3, 7);
    const road = { x: patch.x + 1, y: patch.y + 5 };
    expect(world.applyUserEdit({ type: 'setGround', x: road.x, y: road.y, ground: 'road' }).ok).toBe(true);
    return { editor, world, road };
  }

  it('says a sapling south of a road will grow over it, and still allows it', async () => {
    const { editor, road } = await withRoad();
    const south = { x: road.x, y: road.y + 1 };
    expect(editor.preview({ placeable: 'sapling', at: south })).toMatchObject({ ok: true, advice: [`A tree here will grow over the road at ${road.x},${road.y}.`] });
    expect(editor.placeNatural('sapling', south)).toMatchObject({ ok: true });
  });

  it('says nothing for a sapling north of the road', async () => {
    const { editor, road } = await withRoad();
    const reply = editor.preview({ placeable: 'sapling', at: { x: road.x, y: road.y - 1 } });
    expect(reply).toMatchObject({ ok: true });
    expect(reply).not.toHaveProperty('advice');
  });

  it('says nothing for a rock south of the road', async () => {
    const { editor, road } = await withRoad();
    const reply = editor.preview({ placeable: 'rock', at: { x: road.x, y: road.y + 1 } });
    expect(reply).toMatchObject({ ok: true });
    expect(reply).not.toHaveProperty('advice');
  });
});

describe('animals and what a placement really builds', () => {
  it('lists animals in their own category with their species', async () => {
    const { editor } = await setup();
    const cow = editor.catalogue().placeables.find((p) => p.id === 'cow');
    expect(cow).toMatchObject({ category: 'animals', animal: 'cow', feature: null, ground: null, instantOnly: true });
  });

  it('places an animal on click, removes it with the eraser, and brings it back on undo', async () => {
    const { editor, world } = await setup();
    const at = freeSpot(world, 1, 1);
    expect(editor.place({ placeable: 'sheep', at })).toMatchObject({ ok: true });
    expect(world.animals().filter((a) => a.species === 'sheep')).toHaveLength(1);
    expect(editor.undo()).toMatchObject({ ok: true });
    expect(world.animals()).toHaveLength(0);
    editor.place({ placeable: 'dog', at });
    const dog = world.animals()[0];
    expect(dog?.species).toBe('dog');
    expect(editor.removeAnimal(dog?.id ?? '')).toMatchObject({ ok: true });
    expect(world.animals()).toHaveLength(0);
    expect(editor.undo()).toMatchObject({ ok: true });
    expect(world.animals().map((a) => a.species)).toEqual(['dog']);
    expect(editor.removeAnimal('nobody')).toMatchObject({ ok: false });
  });

  it('shows the gate in a wall run and the bridge in a road, from the simulation own plan', async () => {
    const { editor, world } = await setup();
    const at = freeSpot(world, 8, 8);
    const wall = editor.preview({ placeable: 'wall', around: { x0: at.x, y0: at.y, x1: at.x + 5, y1: at.y + 5 } });
    expect(wall.ok && wall.tileKinds).toContain('gate');
    expect(wall.ok && wall.tileKinds.length).toBe(wall.ok ? wall.tiles.length : -1);
    const road = editor.preview({ placeable: 'road', from: { x: 0, y: 0 }, to: { x: world.map.width - 1, y: world.map.height - 1 } });
    if (road.ok) expect(road.tileKinds.every((k) => k === null || k === 'bridge')).toBe(true);
  });

  it('asks the simulation whether a move would be allowed, with its own reason', async () => {
    const { editor, world } = await setup();
    const tree = [...world.features()].find((f) => f.kind === 'tree');
    const from = { x: tree?.x ?? 0, y: tree?.y ?? 0 };
    const to = { x: 0, y: 0 };
    const dry = world.previewUserEdit({ type: 'moveFeature', from, to });
    const reply = editor.previewMove(from, to);
    expect(reply.ok).toBe(dry.ok);
    if (!dry.ok && !reply.ok) expect(reply.reason.toLowerCase()).toBe(dry.reason.toLowerCase().replace(/[.]?$/, '.'));
  });
});

describe('moving and removing', () => {
  it('moves a tree and a two-tile building as one piece, and explains a refusal', async () => {
    const { editor, world } = await setup();
    const at = freeSpot(world, 2, 2);
    editor.place({ placeable: 'hut', at });
    const to = freeSpot(world, 2, 2, 40);
    // Any tile of the footprint finds the hut.
    expect(editor.previewMove({ x: at.x + 1, y: at.y + 1 }, to)).toMatchObject({ ok: true });
    expect(editor.moveFeature({ x: at.x + 1, y: at.y + 1 }, to)).toMatchObject({ ok: true });
    expect(world.map.featureAt(to.x + 1, to.y + 1)?.kind).toBe('hut');
    expect(world.map.featureAt(at.x, at.y)).toBeUndefined();
    const blocked = editor.previewMove(to, { x: to.x + 1, y: to.y });
    expect(blocked).toEqual({ ok: true, summary: 'It fits there.' });
    const tree = [...world.features()].find((f) => f.kind === 'tree');
    expect(tree).toBeDefined();
    const refused = editor.previewMove({ x: to.x, y: to.y }, { x: tree?.x ?? 0, y: tree?.y ?? 0 });
    expect(refused.ok).toBe(false);
    expect(!refused.ok && refused.reason).toMatch(/in the way/);
    expect(editor.previewMove({ x: 0, y: 0 }, { x: -1, y: 0 }).ok).toBe(false);
  });

  it('removes a feature, and puts it back on undo', async () => {
    const { editor, world } = await setup();
    const tree = [...world.features()].find((f) => f.kind === 'tree');
    if (!tree) throw new Error('The test world has no tree');
    expect(editor.removeFeature({ x: tree.x, y: tree.y })).toMatchObject({ ok: true });
    expect(world.map.featureAt(tree.x, tree.y)).toBeUndefined();
    const undone = editor.undo();
    expect(undone).toMatchObject({ ok: true });
    expect(undone.ok && undone.partial).toMatch(/as new/);
    expect(world.map.featureAt(tree.x, tree.y)?.kind).toBe('tree');
  });

  it('cancels a site when it is removed, and brings it back as a new one on undo', async () => {
    const { editor, world } = await setup('survival');
    const at = freeSpot(world, 2, 2);
    editor.place({ placeable: 'hut', at });
    expect(editor.removeFeature(at)).toMatchObject({ ok: true });
    expect(world.sites()).toHaveLength(0);
    const undone = editor.undo();
    expect(undone).toMatchObject({ ok: true, partial: 'Its progress starts over.' });
    expect(world.sites()).toHaveLength(1);
  });

  it('moves a thing back on undo', async () => {
    const { editor, world } = await setup();
    const a = freeSpot(world, 1, 1);
    const b = freeSpot(world, 1, 1, 30);
    editor.placeNatural('rock', a);
    editor.moveFeature(a, b);
    expect(world.map.featureAt(b.x, b.y)?.kind).toBe('rock');
    expect(editor.undo()).toMatchObject({ ok: true });
    expect(world.map.featureAt(a.x, a.y)?.kind).toBe('rock');
    expect(world.map.featureAt(b.x, b.y)).toBeUndefined();
  });
});

describe('painting ground', () => {
  /** A row of `n` free tiles, left to right. */
  function row(world: World, n: number, skip = 0): TilePoint[] {
    const a = freeSpot(world, n, 1, skip);
    return Array.from({ length: n }, (_, i) => ({ x: a.x + i, y: a.y }));
  }
  const groundOf = (world: World, tiles: readonly TilePoint[]): string[] => tiles.map((t) => world.map.groundAt(t.x, t.y));

  it('lists every ground kind in the catalogue and marks the ones that are not for painting', async () => {
    const { editor } = await setup();
    const grounds = new Map(editor.catalogue().grounds.map((g) => [g.id, g]));
    for (const id of ['grass', 'meadow', 'dirt', 'sand', 'stone']) expect(grounds.get(id)).toMatchObject({ unpaintable: false, farmland: false });
    expect(grounds.get('road')).toMatchObject({ unpaintable: true });
    expect(grounds.get('tilled_soil')).toMatchObject({ unpaintable: true, farmland: true });
  });

  it('paints a stroke over several calls as one undo step, and one undo gives every tile its own earlier ground back', async () => {
    const { editor, world, updates } = await setup();
    const tiles = row(world, 6);
    // Make the tiles differ, so "restores each tile's previous ground" is a real test.
    expect(editor.paintGround('dirt', tiles.slice(0, 1), false).ok).toBe(true);
    expect(editor.paintGround('meadow', tiles.slice(1, 2), false).ok).toBe(true);
    const mixed = groundOf(world, tiles);
    const depth = editor.undoState().depth;

    expect(editor.paintGround('stone', tiles.slice(0, 2), false)).toMatchObject({ ok: true, summary: 'Painted 2 tiles of stone.' });
    expect(editor.paintGround('stone', tiles.slice(2, 4), true)).toMatchObject({ ok: true });
    expect(editor.paintGround('stone', tiles.slice(1, 6), true)).toMatchObject({ ok: true, summary: 'Painted 2 tiles of stone.' });
    expect(groundOf(world, tiles)).toEqual(Array(6).fill('stone'));
    expect(editor.undoState()).toEqual({ depth: depth + 1, next: 'the stone you painted' });
    // The terrain reaches the view through the ordinary change path.
    expect(updates.flatMap((u) => u.changes).filter((c) => c.type === 'ground' && c.ground === 'stone')).toHaveLength(6);

    expect(editor.undo()).toEqual({ ok: true, summary: 'Undid the stone you painted.', remaining: depth });
    expect(groundOf(world, tiles)).toEqual(mixed);
  });

  it('keeps two strokes apart, and a stroke whose first call painted nothing does not join the one before', async () => {
    const { editor, world } = await setup();
    // The hut goes first: free spots keep clear of what already stands.
    const hut = freeSpot(world, 2, 2);
    expect(editor.place({ placeable: 'hut', at: hut }).ok).toBe(true);
    const tiles = row(world, 4);
    const start = editor.undoState().depth;
    const original = groundOf(world, tiles);
    editor.paintGround('sand', [tiles[0] as TilePoint], false);
    // A press that lands on the hut paints nothing, then the drag reaches free tiles.
    expect(editor.paintGround('stone', [hut], false)).toMatchObject({ ok: false });
    expect(editor.paintGround('stone', [tiles[2] as TilePoint, tiles[3] as TilePoint], true)).toMatchObject({ ok: true });
    expect(editor.undoState().depth).toBe(start + 2);
    editor.undo();
    expect(groundOf(world, tiles)).toEqual(['sand', original[1], original[2], original[3]]);
    editor.undo();
    expect(groundOf(world, tiles)).toEqual(original);
  });

  it('refuses under a building, a road and water with the simulation reason, and skips them inside a stroke', async () => {
    const { editor, world } = await setup();
    // A hut, then a road, then the free tiles: each keeps clear of what is already there.
    const hut = freeSpot(world, 2, 2);
    editor.place({ placeable: 'hut', at: hut });
    const a = freeSpot(world, 6, 1);
    editor.place({ placeable: 'road', from: a, to: { x: a.x + 3, y: a.y } });
    const roadTile = { x: a.x + 1, y: a.y };
    expect(world.map.groundAt(roadTile.x, roadTile.y)).toBe('road');
    const free = row(world, 2);
    const water = findWater(world);

    expect(editor.previewGround('sand', hut)).toEqual({ ok: false, reason: 'The ground under a hut cannot be repainted.' });
    expect(editor.previewGround('sand', roadTile)).toEqual({ ok: false, reason: 'The ground under a road cannot be repainted.' });
    expect(editor.previewGround('sand', water)).toEqual({ ok: false, reason: 'The ground under water cannot be repainted.' });
    expect(editor.previewGround('sand', free[0] as TilePoint)).toMatchObject({ ok: true });
    const depth = editor.undoState().depth;
    expect(editor.paintGround('sand', [hut], false)).toEqual({ ok: false, reason: 'The ground under a hut cannot be repainted.' });
    expect(editor.undoState().depth).toBe(depth);
    // Mixed: the free tile is painted, the rest are quietly left.
    expect(editor.paintGround('sand', [hut, roadTile, water, ...free], false)).toMatchObject({ ok: true, summary: 'Painted 2 tiles of sand.' });
    expect(world.map.groundAt(roadTile.x, roadTile.y)).toBe('road');
    expect(world.map.groundAt(hut.x, hut.y)).not.toBe('sand');
  });

  it('painting the ground a tile already has says so and leaves nothing to undo', async () => {
    const { editor, world } = await setup();
    const [tile] = row(world, 1);
    if (!tile) throw new Error('no tile');
    const here = world.map.groundAt(tile.x, tile.y);
    const depth = editor.undoState().depth;
    expect(editor.paintGround(here, [tile], false)).toEqual({ ok: true, summary: `Already ${here}.` });
    expect(editor.undoState().depth).toBe(depth);
  });

  it('leaves a tile alone on undo when it was built over or painted again since', async () => {
    const { editor, world } = await setup();
    const at = freeSpot(world, 2, 2);
    const border = { x: at.x - 1, y: at.y - 1 };
    const original = world.map.groundAt(border.x, border.y);
    expect(editor.paintGround('sand', [border, at], false).ok).toBe(true);
    // Built outside the editor's journal, so the paint is the step undone next.
    world.place({ placeable: 'hut', at, source: 'user' });
    world.completeConstructionNow();
    expect(world.map.featureAt(at.x, at.y)?.kind).toBe('hut');
    const undone = editor.undo();
    expect(undone).toMatchObject({ ok: true, partial: '1 tile had been changed again or built over and was left.' });
    expect(world.map.groundAt(border.x, border.y)).toBe(original);
    expect(world.map.groundAt(at.x, at.y)).toBe('sand');
  });

  it('keeps trees where they stand when their ground is painted', async () => {
    const { editor, world } = await setup();
    const tree = [...world.features()].find((f) => f.kind === 'tree' && world.map.waterAt(f.x, f.y) === 0 && world.map.groundAt(f.x, f.y) !== 'sand');
    if (!tree) throw new Error('The test world has no tree on dry land');
    expect(editor.paintGround('sand', [{ x: tree.x, y: tree.y }], false)).toMatchObject({ ok: true });
    expect(world.map.featureAt(tree.x, tree.y)?.kind).toBe('tree');
  });
});

describe('undo', () => {
  it('goes back through placing, moving and removing in order, and remembers at least twenty edits', async () => {
    const { editor, world } = await setup();
    expect(editor.undo()).toEqual({ ok: false, reason: 'There is nothing to undo.', remaining: 0 });
    const spots = Array.from({ length: 24 }, (_, i) => freeSpot(world, 1, 1, i * 8));
    for (const spot of spots) expect(editor.placeNatural('rock', spot).ok).toBe(true);
    expect(editor.undoState().depth).toBe(24);
    expect(editor.undoState().next).toBe('the rock you planted');
    expect(UNDO_LIMIT).toBeGreaterThanOrEqual(20);
    for (let i = 0; i < 24; i++) expect(editor.undo().ok).toBe(true);
    for (const spot of spots) expect(world.map.featureAt(spot.x, spot.y)).toBeUndefined();
    expect(editor.undoState()).toEqual({ depth: 0, next: null });
  });

  it('forgets the oldest edits past the limit', async () => {
    const { editor, world } = await setup();
    const spots = Array.from({ length: UNDO_LIMIT + 3 }, (_, i) => freeSpot(world, 1, 1, i * 4));
    for (const spot of spots) editor.placeNatural('pebbles', spot);
    expect(editor.undoState().depth).toBe(UNDO_LIMIT);
  });
});

function findWater(world: World): TilePoint {
  for (let y = 0; y < world.map.height; y++) for (let x = 0; x < world.map.width; x++) if (world.map.waterAt(x, y) > 0) return { x, y };
  throw new Error('No water in the test world');
}

it.each([
  ['creative', true], ['survival', true], ['survival', false],
] as const)('undo restores an absorbed dam tile in %s (finished: %s)', async (mode, finished) => {
  const elevation = [
    '999999999', '999998999', '999996999',
    '999222299', '999222299', '999222299', '999222299', '999222299',
    '999995999', '999994999', '999993999',
  ];
  const grid = new TileGrid(9, elevation.length, 'grass');
  elevation.forEach((row, y) => [...row].forEach((level, x) => grid.setElevation(x, y, Number(level))));
  grid.addFeature({ id: 'f1', kind: 'spring', x: 5, y: 1, w: 1, h: 1, usesLeft: 0, placedBy: 'world', changeAtMs: null });
  const world = World.fromParts({ grid, seed: 1, villagers: [{ id: 'mia', name: 'Mia', at: { x: 1, y: 1 } }] });
  const service = new WorldService({
    store: new InMemoryDocumentStore(), scheduler: idle, now: () => 1_000_000,
    newSeed: () => 3, reportError: () => undefined, log: () => undefined, prepare: () => world,
  });
  await service.start();
  const editor = new EditorService(service);
  const at = { x: 4, y: 5 };
  const preview = editor.preview({ placeable: 'dam', at });
  if (!preview.ok) throw new Error(preview.reason);
  const bank = preview.tiles[0]!;
  expect(world.applyUserEdit({ type: 'placeFeature', kind: 'dam', ...bank })).toMatchObject({ ok: true });
  const before = world.features().find((feature) => feature.kind === 'dam')!;
  world.setMode(mode);
  expect(editor.preview({ placeable: 'dam', at })).toMatchObject({
    ok: true, tiles: preview.tiles,
    cost: mode === 'creative' ? {} : { stone: 2 * (preview.tiles.length - 1), wood: preview.tiles.length - 1 },
  });
  expect(editor.place({ placeable: 'dam', at })).toMatchObject({ ok: true });
  if (mode === 'survival') {
    expect(world.map.featureAt(bank.x, bank.y)?.dam).toEqual(before.dam);
    expect(world.sites()).toHaveLength(preview.tiles.length - 1);
    if (finished) world.completeConstructionNow();
  }
  if (finished) expect(world.map.featureAt(bank.x, bank.y)?.dam?.group).not.toBe(before.dam?.group);
  expect(editor.undo()).toMatchObject({ ok: true });
  expect(world.map.featureAt(bank.x, bank.y)).toEqual(before);
  expect(world.features().filter((feature) => feature.kind === 'dam')).toEqual([before]);
  expect(world.sites()).toHaveLength(0);
});
