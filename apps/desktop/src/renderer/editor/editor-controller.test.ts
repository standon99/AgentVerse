import { describe, expect, it } from 'vitest';
import type { EditorBridge, EditorPlacement, EditReply, PlaceableCatalogue, PlaceableInfo, PlaceReply, PlacementPreviewReply, TilePoint, WorldFeature, WorldView } from '@agentverse/protocol';
import { WorldState } from '../game/world-state.js';
import { EditorController } from './editor-controller.js';

const info = (over: Partial<PlaceableInfo> & { id: string }): PlaceableInfo => ({
  title: over.id,
  description: '',
  category: 'housing',
  custom: false,
  feature: over.id,
  ground: null,
  animal: null,
  footprint: { w: 1, h: 1 },
  modes: ['single'],
  cost: {},
  workSeconds: 0,
  instantOnly: false,
  blocksMovement: true,
  natural: false,
  ...over,
});

const CATALOGUE: PlaceableCatalogue = {
  placeables: [
    info({ id: 'hut', title: 'Hut', footprint: { w: 2, h: 2 }, cost: { wood: 6 }, workSeconds: 40 }),
    info({ id: 'wall', title: 'Wall', modes: ['line', 'perimeter'], category: 'infrastructure' }),
    info({ id: 'dam', title: 'Stone dam', modes: ['line'], category: 'infrastructure', blocksMovement: false }),
    info({ id: 'great_dam', title: 'Great dam', modes: ['line'], category: 'infrastructure', blocksMovement: false }),
    info({ id: 'rock', title: 'Rock', natural: true, instantOnly: true, category: 'nature' }),
    info({ id: 'road', title: 'Road', feature: null, ground: 'road', modes: ['line'], category: 'infrastructure', blocksMovement: false }),
    info({ id: 'sheep', title: 'Sheep', feature: null, animal: 'sheep', category: 'animals', instantOnly: true, blocksMovement: false }),
    info({ id: 'custom:flag', title: 'Flag', custom: true, instantOnly: true, category: 'decoration' }),
  ],
  grounds: [
    { id: 'grass', label: 'grass', farmland: false, unpaintable: false },
    { id: 'sand', label: 'sand', farmland: false, unpaintable: false },
    { id: 'road', label: 'road', farmland: false, unpaintable: true },
  ],
};

function view(features: WorldFeature[]): WorldView {
  const size = 40;
  return {
    seed: 't',
    width: size,
    height: size,
    timeMs: 0,
    dayPhase: 'day',
    ground: Array<string>(size * size).fill('grass'),
    water: Array<number>(size * size).fill(0),
    weather: 'clear',
    weatherHeld: false,
    mode: 'creative',
    resources: { wood: 0, stone: 0 },
    features,
    animals: [],
    villagers: [],
    featureKinds: [
      { id: 'tree', label: 'tree', tags: ['tree'], blocksMovement: true },
      { id: 'hut', label: 'hut', tags: ['building'], blocksMovement: true },
      { id: 'spring', label: 'spring', tags: ['spring', 'water_source'], blocksMovement: true },
      { id: 'construction_site', label: 'construction site', tags: ['site'], blocksMovement: false },
    ],
    centre: { x: 20, y: 20 },
  };
}

class FakeBridge implements EditorBridge {
  previews: EditorPlacement[] = [];
  placed: { request: EditorPlacement }[] = [];
  naturals: { kind: string; at: TilePoint; variant: number | undefined }[] = [];
  moves: { from: TilePoint; to: TilePoint }[] = [];
  moveChecks: { from: TilePoint; to: TilePoint }[] = [];
  removed: TilePoint[] = [];
  removedAnimals: string[] = [];
  async removeAnimal(id: string): Promise<EditReply> {
    this.removedAnimals.push(id);
    return { ok: true, summary: 'Removed.' };
  }
  cancelled: string[] = [];
  undone = 0;
  previewReply: (request: EditorPlacement) => PlacementPreviewReply = (request) => ({ ok: true, tiles: request.at ? [request.at] : [], tileKinds: request.at ? ['hut'] : [], cost: { wood: 6 }, workSeconds: 40, summary: '' });
  moveReply: EditReply = { ok: true, summary: 'Moved.' };
  depth = 0;
  async getPlaceables(): Promise<PlaceableCatalogue> {
    return CATALOGUE;
  }
  onPlaceablesChanged(): () => void {
    return () => undefined;
  }
  async previewPlacement(request: EditorPlacement): Promise<PlacementPreviewReply> {
    this.previews.push(request);
    return this.previewReply(request);
  }
  async placeThing(request: EditorPlacement): Promise<PlaceReply> {
    this.placed.push({ request });
    this.depth++;
    return { ok: true, placementId: null, tiles: [], summary: 'Placed it.' };
  }
  async placeNatural(kind: string, at: TilePoint, variant?: number): Promise<PlaceReply> {
    this.naturals.push({ kind, at, variant });
    this.depth++;
    return { ok: true, placementId: null, tiles: [at], summary: 'Planted.' };
  }
  async cancelPlacement(id: string): Promise<EditReply> {
    this.cancelled.push(id);
    return { ok: true, summary: 'Cancelled.' };
  }
  async previewMove(from: TilePoint, to: TilePoint): Promise<EditReply> {
    this.moveChecks.push({ from, to });
    return this.moveReply;
  }
  async moveFeature(from: TilePoint, to: TilePoint): Promise<EditReply> {
    this.moves.push({ from, to });
    return this.moveReply;
  }
  async removeFeature(at: TilePoint): Promise<EditReply> {
    this.removed.push(at);
    return { ok: true, summary: 'Removed.' };
  }
  async finishNow(): Promise<EditReply> {
    return { ok: true, summary: 'Done.' };
  }
  async undoEdit() {
    this.undone++;
    this.depth = Math.max(0, this.depth - 1);
    return { ok: true as const, summary: 'Undid it.', remaining: this.depth };
  }
  async getUndoState() {
    return { depth: this.depth, next: this.depth > 0 ? 'the last thing' : null };
  }
  groundChecks: { ground: string; at: TilePoint }[] = [];
  painted: { ground: string; tiles: TilePoint[]; continuing: boolean }[] = [];
  groundCheckReply: EditReply = { ok: true, summary: 'It can be painted.' };
  paintReply: EditReply = { ok: true, summary: 'Painted.' };
  async previewGround(ground: string, at: TilePoint): Promise<EditReply> {
    this.groundChecks.push({ ground, at });
    return this.groundCheckReply;
  }
  async paintGround(ground: string, tiles: readonly TilePoint[], continuing: boolean): Promise<EditReply> {
    this.painted.push({ ground, tiles: [...tiles], continuing });
    if (!continuing) this.depth++;
    return this.paintReply;
  }
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

async function editor(features: WorldFeature[] = []) {
  const bridge = new FakeBridge();
  const world = new WorldState(() => 0);
  world.load(view(features));
  const notices: { text: string; tone: string }[] = [];
  const controller = new EditorController({ bridge, world, notify: (text, tone) => notices.push({ text, tone }) });
  await controller.connect();
  controller.setActive(true);
  return { bridge, world, controller, notices };
}

const tree: WorldFeature = { id: 'f1', kind: 'tree', x: 5, y: 5 };
const hut: WorldFeature = { id: 'f2', kind: 'hut', x: 10, y: 10, w: 2, h: 2 };

describe('tools and the palette', () => {
  it('starts on select; choosing a palette entry turns Place on, and putting it away turns it off', async () => {
    const { controller } = await editor();
    expect(controller.tool).toBe('select');
    controller.chooseEntry('hut');
    expect(controller.tool).toBe('place');
    expect(controller.snapshot().entryId).toBe('hut');
    expect(controller.dropEntry()).toBe(true);
    expect(controller.tool).toBe('select');
    expect(controller.dropEntry()).toBe(false);
  });

  it('choosing the chosen entry again puts it away', async () => {
    const { controller } = await editor();
    controller.chooseEntry('hut');
    controller.chooseEntry('hut');
    expect(controller.chosen).toBeUndefined();
    expect(controller.tool).toBe('select');
  });

  it('switching to erase or select puts the chosen thing away; Place alone does nothing without one', async () => {
    const { controller } = await editor();
    controller.chooseEntry('hut');
    controller.setTool('erase');
    expect(controller.tool).toBe('erase');
    expect(controller.chosen).toBeUndefined();
    controller.setTool('place');
    expect(controller.tool).toBe('erase');
  });

  it('closing the editor puts everything away', async () => {
    const { controller } = await editor();
    controller.chooseEntry('hut');
    controller.setActive(false);
    expect(controller.chosen).toBeUndefined();
    expect(controller.ghost()).toBeUndefined();
  });

  it('lets a wall be a line or a ring but a hut only one thing', async () => {
    const { controller } = await editor();
    controller.chooseEntry('wall');
    expect(controller.mode).toBe('line');
    controller.setShape('perimeter');
    expect(controller.mode).toBe('perimeter');
    controller.chooseEntry('hut');
    controller.setShape('line');
    expect(controller.mode).toBe('single');
  });
});

describe('previews', () => {
  it('asks only when the tile under the cursor changes', async () => {
    const { controller, bridge } = await editor();
    controller.chooseEntry('hut');
    for (let i = 0; i < 20; i++) controller.hover({ x: 8, y: 8 }, undefined);
    await flush();
    controller.hover({ x: 9, y: 8 }, undefined);
    controller.hover({ x: 9, y: 8 }, undefined);
    await flush();
    expect(bridge.previews.map((p) => p.at)).toEqual([{ x: 8, y: 8 }, { x: 9, y: 8 }]);
  });

  it('shows a ghost of the real kind at the footprint, tinted by what the simulation said', async () => {
    const { controller, bridge } = await editor();
    bridge.previewReply = () => ({ ok: false, reason: 'Tile 8,8 is under water.' });
    controller.chooseEntry('hut');
    controller.hover({ x: 8, y: 8 }, undefined);
    await flush();
    const ghost = controller.ghost();
    expect(ghost?.state).toBe('refused');
    expect(ghost?.features).toMatchObject([{ kind: 'hut', x: 8, y: 8, w: 2, h: 2 }]);
    expect(ghost?.tiles).toHaveLength(4);
    expect(controller.snapshot()).toMatchObject({ status: 'Tile 8,8 is under water.', tone: 'refusal' });
  });

  it('draws the gate in a wall run and the bridge in a road, as the simulation planned them', async () => {
    const { controller, bridge } = await editor();
    bridge.previewReply = (request) => {
      const tiles = request.along ?? [{ x: 3, y: 3 }, { x: 4, y: 3 }, { x: 5, y: 3 }, { x: 6, y: 3 }];
      return {
        ok: true,
        tiles,
        tileKinds: request.placeable === 'wall' ? tiles.map((_, i) => (i === 1 ? 'gate' : 'wall')) : tiles.map((t, i) => (i === 1 || i === 2 ? 'bridge' : null)),
        tileStates: tiles.map(() => 'allowed' as const),
        cost: {},
        workSeconds: 0,
        summary: '',
      };
    };
    controller.chooseEntry('wall');
    controller.drawStart({ x: 3, y: 3 });
    controller.drawMove({ x: 6, y: 3 });
    controller.hover({ x: 6, y: 3 }, undefined);
    await flush();
    expect(controller.ghost()?.features.map((f) => f.kind)).toEqual(['wall', 'gate', 'wall', 'wall']);
    controller.cancelDraw();
    controller.chooseEntry('wall');
    controller.chooseEntry('road');
    controller.drawStart({ x: 3, y: 3 });
    controller.drawMove({ x: 6, y: 3 });
    controller.hover({ x: 6, y: 3 }, undefined);
    await flush();
    // A road is ground; only the bridge pieces over water are things.
    expect(controller.ghost()?.features.map((f) => `${f.kind}@${f.x}`)).toEqual(['bridge@4', 'bridge@5']);
    expect(controller.ghost()?.tiles).toHaveLength(4);
  });

  it('places an animal on a click like another single thing, and the eraser takes one away', async () => {
    const { controller, bridge } = await editor();
    controller.chooseEntry('sheep');
    expect(controller.mode).toBe('single');
    controller.placeAt({ x: 7, y: 7 });
    await flush();
    expect(bridge.placed.map((p) => p.request.placeable)).toEqual(['sheep']);
    controller.dropEntry();
    controller.setTool('erase');
    controller.eraseAnimal('a7');
    await flush();
    expect(bridge.removedAnimals).toEqual(['a7']);
  });

  it('says cost and how it will be built when allowed, and keeps its colour while a new answer is awaited', async () => {
    const { controller } = await editor();
    controller.chooseEntry('hut');
    controller.hover({ x: 8, y: 8 }, undefined);
    await flush();
    expect(controller.snapshot().status).toBe('Hut. Cost: 6 wood. Appears at once.');
    controller.hover({ x: 12, y: 8 }, undefined);
    expect(controller.ghost()?.state).toBe('allowed');
  });

  it('shows advice for the current allowed preview and still places it on a click', async () => {
    const { controller, bridge } = await editor();
    const at = { x: 8, y: 8 };
    const advice = ['Find a road.', 'Leave room.'];
    const ordinaryPreview = bridge.previewReply;
    bridge.previewReply = (request) => request.at?.x === at.x
      ? { ok: true, tiles: [at], tileKinds: ['hut'], cost: { wood: 6 }, workSeconds: 40, summary: '', advice }
      : { ok: false, reason: 'The ground is under water.' };
    controller.chooseEntry('hut');
    controller.hover(at, undefined);
    const pendingKey = controller.ghost()?.key;
    await flush();
    expect(controller.ghost()?.state).toBe('caution');
    expect(controller.ghost()?.key).not.toBe(pendingKey);
    expect(controller.snapshot()).toMatchObject({ status: 'Hut. Cost: 6 wood. Appears at once.', tone: 'normal', advice });

    controller.hover({ x: 9, y: 8 }, undefined);
    expect(controller.snapshot().advice).toBeUndefined();
    expect(controller.ghost()?.state).toBe('caution');
    await flush();
    expect(controller.ghost()?.state).toBe('refused');
    expect(controller.snapshot()).toMatchObject({ status: 'The ground is under water.', tone: 'refusal', advice: undefined });

    controller.hover(at, undefined);
    await flush();
    controller.placeAt(at);
    await flush();
    expect(bridge.placed).toEqual([{ request: { placeable: 'hut', at } }]);

    bridge.previewReply = ordinaryPreview;
    controller.hover(at, undefined);
    await flush();
    expect(controller.ghost()?.state).toBe('allowed');
    expect(controller.snapshot().advice).toBeUndefined();
  });

  it('draws nothing when the pointer is off the map', async () => {
    const { controller } = await editor();
    controller.chooseEntry('hut');
    controller.hover(undefined, undefined);
    expect(controller.ghost()).toBeUndefined();
  });
});

describe('placing', () => {
  it('a click places one thing and keeps the entry for the next, letting the world decide how it is built', async () => {
    const { controller, bridge, notices } = await editor();
    controller.chooseEntry('hut');
    controller.placeAt({ x: 8, y: 8 });
    await flush();
    controller.placeAt({ x: 20, y: 8 });
    await flush();
    expect(bridge.placed).toEqual([
      { request: { placeable: 'hut', at: { x: 8, y: 8 } } },
      { request: { placeable: 'hut', at: { x: 20, y: 8 } } },
    ]);
    expect(controller.chosen?.id).toBe('hut');
    expect(notices.map((n) => n.text)).toEqual(['Placed it.', 'Placed it.']);
    expect(controller.snapshot().undoDepth).toBe(2);
  });

  it('plants nature straight onto the tile', async () => {
    const { controller, bridge } = await editor();
    controller.chooseEntry('rock');
    controller.hover({ x: 2, y: 4 }, undefined);
    const first = controller.ghost()?.features[0]?.variant;
    expect(first).toBeTypeOf('number');
    controller.hover({ x: 3, y: 4 }, undefined);
    expect(controller.ghost()?.features[0]?.variant).toBe(first);
    controller.placeAt({ x: 3, y: 4 });
    await flush();
    expect(bridge.naturals).toEqual([{ kind: 'rock', at: { x: 3, y: 4 }, variant: first }]);
    const next = controller.ghost()?.features[0]?.variant;
    expect(next).toBeTypeOf('number');
    expect(next).not.toBe(first);
    controller.placeAt({ x: 4, y: 4 });
    await flush();
    expect(bridge.naturals[1]).toMatchObject({ variant: next });
    expect(bridge.placed).toEqual([]);
  });

  it('lays a freehand run: press, drag, release places every tile as one along edit', async () => {
    const { controller, bridge } = await editor();
    controller.chooseEntry('wall');
    expect(controller.drawsByDragging).toBe(true);
    controller.drawStart({ x: 2, y: 2 });
    controller.hover({ x: 6, y: 2 }, undefined);
    controller.hover({ x: 9, y: 2 }, undefined);
    await flush();
    expect(bridge.previews.length).toBeGreaterThanOrEqual(1);
    expect(bridge.previews[bridge.previews.length - 1]).toEqual({
      placeable: 'wall',
      along: [0, 1, 2, 3, 4, 5, 6, 7].map((dx) => ({ x: 2 + dx, y: 2 })),
    });
    controller.drawEnd({ x: 9, y: 2 });
    await flush();
    expect(bridge.placed).toEqual([{
      request: { placeable: 'wall', along: [0, 1, 2, 3, 4, 5, 6, 7].map((dx) => ({ x: 2 + dx, y: 2 })) },
    }]);
    expect(controller.isDrawing).toBe(false);
  });

  it('shows the whole dam ghost and reports the lake and the cost of its missing tiles', async () => {
    const { controller, bridge } = await editor();
    bridge.previewReply = () => ({
      ok: true,
      tiles: [{ x: 1, y: 4 }, { x: 2, y: 4 }, { x: 3, y: 4 }, { x: 4, y: 4 }, { x: 5, y: 4 }],
      tileKinds: ['dam', 'dam', 'dam', 'dam', 'dam'],
      dam: { axis: 'row', spillway: { x: 3, y: 4 } },
      cost: { stone: 6, wood: 3 },
      workSeconds: 36,
      summary: 'Stone dam, 5 tiles. A lake of 9 tiles would form. The water leaves over the spillway.',
      advice: ['The water would leave the valley at 0,3 before it reached the spillway.'],
    });
    controller.chooseEntry('dam');
    expect(controller.mode).toBe('line');
    controller.drawStart({ x: 2, y: 4 });
    controller.hover({ x: 4, y: 4 }, undefined);
    await flush();
    expect(controller.ghost()?.tiles).toEqual([{ x: 1, y: 4 }, { x: 2, y: 4 }, { x: 3, y: 4 }, { x: 4, y: 4 }, { x: 5, y: 4 }]);
    expect(controller.ghost()?.features.every((f) => f.kind === 'dam' && f.damGroup === 'ghost:dam' && f.dam?.axis === 'row')).toBe(true);
    expect(controller.ghost()?.features.filter((f) => f.dam?.spillway).map((f) => [f.x, f.y])).toEqual([[3, 4]]);
    expect(controller.ghost()?.state).toBe('caution');
    expect(controller.snapshot().status).toContain('A lake of 9 tiles would form.');
    expect(controller.snapshot().status).toContain('Cost: 6 stone, 3 wood.');
    expect(controller.snapshot().advice?.[0]).toContain('0,3');
  });

  it('a press and release on one tile places a single piece, and Escape while drawing places nothing', async () => {
    const { controller, bridge } = await editor();
    controller.chooseEntry('wall');
    controller.drawStart({ x: 2, y: 2 });
    controller.drawEnd({ x: 2, y: 2 });
    await flush();
    expect(bridge.placed[0]?.request).toEqual({ placeable: 'wall', along: [{ x: 2, y: 2 }] });
    controller.drawStart({ x: 4, y: 4 });
    expect(controller.dropEntry()).toBe(true);
    controller.drawEnd({ x: 8, y: 4 });
    await flush();
    expect(bridge.placed).toHaveLength(1);
    expect(controller.chosen?.id).toBe('wall');
  });

  it('fills gaps in a freehand stroke, skips duplicates, and cancels without placing', async () => {
    const { controller, bridge } = await editor();
    controller.chooseEntry('wall');
    controller.drawStart({ x: 0, y: 0 });
    controller.drawMove({ x: 3, y: 0 });
    controller.drawMove({ x: 3, y: 0 });
    controller.drawMove({ x: 1, y: 0 });
    expect(controller.ghost()?.tiles).toEqual([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }]);
    controller.cancelDraw();
    expect(controller.isDrawing).toBe(false);
    expect(bridge.placed).toEqual([]);
    expect(controller.ghost()?.tiles).toBeUndefined();
  });

  it('keeps a freehand stroke when the pointer leaves the map, and still places on release', async () => {
    const { controller, bridge } = await editor();
    controller.chooseEntry('road');
    controller.drawStart({ x: 4, y: 4 });
    controller.drawMove({ x: 6, y: 4 });
    controller.hover(undefined, undefined);
    expect(controller.isDrawing).toBe(true);
    expect(controller.ghost()?.tiles.map((t) => `${t.x},${t.y}`)).toEqual(['4,4', '5,4', '6,4']);
    controller.drawEnd({ x: 6, y: 4 });
    await flush();
    expect(bridge.placed[0]?.request).toEqual({ placeable: 'road', along: [{ x: 4, y: 4 }, { x: 5, y: 4 }, { x: 6, y: 4 }] });
  });

  it('outlines refused tiles of a stroke in red and allowed ones in green', async () => {
    const { controller, bridge } = await editor();
    bridge.previewReply = (request) => {
      const tiles = request.along ?? [];
      return {
        ok: true,
        tiles,
        tileKinds: tiles.map(() => 'wall'),
        tileStates: tiles.map((t) => (t.x === 5 ? 'refused' : 'allowed')),
        cost: { wood: 2 },
        workSeconds: 0,
        summary: 'Placed 2 tiles and skipped 1.',
      };
    };
    controller.chooseEntry('wall');
    controller.drawStart({ x: 4, y: 4 });
    controller.drawMove({ x: 6, y: 4 });
    controller.hover({ x: 6, y: 4 }, undefined);
    await flush();
    expect(controller.ghost()?.tileStates).toEqual(['allowed', 'refused', 'allowed']);
    expect(controller.ghost()?.state).not.toBe('refused');
  });

  it('asks about placement validity at most once per tile entered', async () => {
    const { controller, bridge } = await editor();
    controller.chooseEntry('hut');
    for (let i = 0; i < 10; i++) controller.hover({ x: 5, y: 5 }, undefined);
    await flush();
    const afterFirst = bridge.previews.length;
    expect(afterFirst).toBe(1);
    for (let i = 0; i < 10; i++) controller.hover({ x: 5, y: 5 }, undefined);
    await flush();
    expect(bridge.previews.length).toBe(afterFirst);
    controller.hover({ x: 6, y: 5 }, undefined);
    await flush();
    expect(bridge.previews.length).toBe(afterFirst + 1);
    for (let i = 0; i < 10; i++) controller.hover({ x: 6, y: 5 }, undefined);
    await flush();
    expect(bridge.previews.length).toBe(afterFirst + 1);
  });

  it('moves the ghost to a new tile before the validity answer arrives', async () => {
    const { controller, bridge } = await editor();
    const pending: { resolve: (reply: PlacementPreviewReply) => void }[] = [];
    bridge.previewPlacement = async (request) => {
      bridge.previews.push(request);
      return new Promise((resolve) => pending.push({ resolve }));
    };
    controller.chooseEntry('hut');
    controller.hover({ x: 8, y: 8 }, undefined);
    expect(controller.ghost()?.tiles[0]).toEqual({ x: 8, y: 8 });
    controller.hover({ x: 12, y: 9 }, undefined);
    expect(controller.ghost()?.tiles[0]).toEqual({ x: 12, y: 9 });
    expect(pending).toHaveLength(1);
    pending[0]?.resolve({ ok: true, tiles: [{ x: 8, y: 8 }], tileKinds: ['hut'], cost: {}, workSeconds: 0, summary: '' });
    await flush();
    expect(controller.ghost()?.tiles[0]).toEqual({ x: 12, y: 9 });
  });

  it('rings an area for the perimeter shape', async () => {
    const { controller, bridge } = await editor();
    controller.chooseEntry('wall');
    controller.setShape('perimeter');
    controller.drawStart({ x: 4, y: 4 });
    controller.drawEnd({ x: 8, y: 7 });
    await flush();
    expect(bridge.placed[0]?.request).toEqual({ placeable: 'wall', around: { x0: 4, y0: 4, x1: 8, y1: 7 } });
  });

  it('shows the simulation words as a notice when it refuses', async () => {
    const { controller, bridge, notices } = await editor();
    bridge.placeThing = async () => ({ ok: false, reason: 'A tree is in the way.' });
    controller.chooseEntry('hut');
    controller.placeAt({ x: 5, y: 5 });
    await flush();
    expect(notices).toEqual([{ text: 'A tree is in the way.', tone: 'refusal' }]);
  });
});

describe('moving', () => {
  it.each([0, 19, undefined])('carries the original picture choice %s across tiles', async (variant) => {
    const feature = { ...tree, ...(variant === undefined ? {} : { variant }) };
    const { controller } = await editor([feature]);
    controller.grabStart(feature, { x: tree.x, y: tree.y });
    for (const target of [{ x: 8, y: 10 }, { x: 12, y: 9 }]) {
      controller.grabMove(target);
      expect(controller.ghost()?.artOrigin).toMatchObject({ x: tree.x, y: tree.y });
      expect(controller.ghost()?.features[0]).toMatchObject(target);
      expect(controller.ghost()?.features[0]?.variant).toBe(variant);
    }
  });

  it('lifts a feature by the tile it was gripped on and moves it as one piece', async () => {
    const { controller, bridge } = await editor([hut]);
    expect(controller.grabStart(hut, { x: 11, y: 11 })).toBe(true);
    controller.grabMove({ x: 20, y: 20 });
    await flush();
    expect(controller.ghost()).toMatchObject({ state: 'allowed', tiles: [{ x: 19, y: 19 }, { x: 20, y: 19 }, { x: 19, y: 20 }, { x: 20, y: 20 }] });
    expect(bridge.moveChecks).toEqual([{ from: { x: 10, y: 10 }, to: { x: 19, y: 19 } }]);
    controller.grabDrop({ x: 20, y: 20 });
    await flush();
    expect(bridge.moves).toEqual([{ from: { x: 10, y: 10 }, to: { x: 19, y: 19 } }]);
    expect(controller.grab).toBeUndefined();
  });

  it('shows the simulation reason when it will not fit, and puts the feature back when dropped there', async () => {
    const { controller, bridge, notices } = await editor([tree]);
    bridge.moveReply = { ok: false, reason: 'A hut is in the way at 9,9.' };
    controller.grabStart(tree, { x: 5, y: 5 });
    controller.grabMove({ x: 9, y: 9 });
    await flush();
    expect(controller.ghost()?.state).toBe('refused');
    expect(controller.snapshot()).toMatchObject({ status: 'A hut is in the way at 9,9.', tone: 'refusal' });
    controller.grabDrop({ x: 9, y: 9 });
    await flush();
    expect(notices).toEqual([{ text: 'A hut is in the way at 9,9.', tone: 'refusal' }]);
    expect(controller.grab?.phase).toBe('returning');
    controller.finishGrab();
    expect(controller.grab).toBeUndefined();
  });

  it('drops on its own tile, or Escape, without asking to move anything', async () => {
    const { controller, bridge } = await editor([tree]);
    controller.grabStart(tree, { x: 5, y: 5 });
    controller.grabDrop({ x: 5, y: 5 });
    expect(controller.grab?.phase).toBe('returning');
    controller.finishGrab();
    controller.grabStart(tree, { x: 5, y: 5 });
    controller.grabMove({ x: 9, y: 9 });
    controller.cancelGrab();
    expect(controller.grab?.phase).toBe('returning');
    await flush();
    expect(bridge.moves).toEqual([]);
  });

  it('never lifts a spring, and only with the select tool', async () => {
    const spring: WorldFeature = { id: 'f9', kind: 'spring', x: 1, y: 1 };
    const { controller } = await editor([spring, tree]);
    expect(controller.canGrab(spring)).toBe(false);
    expect(controller.grabStart(spring, { x: 1, y: 1 })).toBe(false);
    controller.setTool('erase');
    expect(controller.canGrab(tree)).toBe(false);
  });
});

describe('erasing', () => {
  it('removes a tree at once and highlights what is under the eraser', async () => {
    const { controller, bridge } = await editor([tree]);
    controller.setTool('erase');
    controller.hover({ x: 5, y: 5 }, tree);
    expect(controller.highlight()).toMatchObject({ tiles: [{ x: 5, y: 5 }] });
    expect(controller.erase(tree)).toBe('removed');
    await flush();
    expect(bridge.removed).toEqual([{ x: 5, y: 5 }]);
  });

  it('asks once before removing a building, and the answer decides', async () => {
    const { controller, bridge } = await editor([hut]);
    controller.setTool('erase');
    expect(controller.erase(hut)).toBe('confirm');
    expect(controller.pendingErase?.label).toBe('hut');
    expect(bridge.removed).toEqual([]);
    expect(controller.cancelErase()).toBe(true);
    expect(controller.erase(hut)).toBe('confirm');
    controller.confirmErase(false);
    await flush();
    expect(bridge.removed).toEqual([{ x: 10, y: 10 }]);
  });

  it('can cancel a whole build from one of its sites', async () => {
    const sites: WorldFeature[] = [0, 1, 2].map((i) => ({ id: `s${i}`, kind: 'construction_site', x: i, y: 0, site: { feature: null, progress: 0, placementId: 'p1' } }));
    const { controller, bridge } = await editor(sites);
    controller.setTool('erase');
    expect(controller.erase(sites[0] as WorldFeature)).toBe('confirm');
    expect(controller.pendingErase?.siblings).toBe(2);
    controller.confirmErase(true);
    await flush();
    expect(bridge.cancelled).toEqual(['p1']);
  });

  it('refuses to remove a spring', async () => {
    const spring: WorldFeature = { id: 'f9', kind: 'spring', x: 1, y: 1 };
    const { controller, notices } = await editor([spring]);
    controller.setTool('erase');
    expect(controller.erase(spring)).toBe('refused');
    expect(notices[0]?.tone).toBe('refusal');
    controller.hover({ x: 1, y: 1 }, spring);
    expect(controller.highlight()).toBeUndefined();
  });
});

describe('undo', () => {
  it('asks the core and reports what it undid, with what it could not restore', async () => {
    const { controller, bridge, notices } = await editor();
    controller.chooseEntry('hut');
    controller.placeAt({ x: 8, y: 8 });
    await flush();
    expect(controller.snapshot()).toMatchObject({ undoDepth: 1, undoNext: 'the last thing' });
    bridge.undoEdit = async () => ({ ok: true as const, summary: 'Put it back.', partial: 'Its age is lost.', remaining: 0 });
    await controller.undo();
    expect(notices[notices.length - 1]).toEqual({ text: 'Put it back. Its age is lost.', tone: 'info' });
  });
});
