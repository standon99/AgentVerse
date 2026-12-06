import { describe, expect, it } from 'vitest';
import type { EditorBridge, EditReply, PlaceableCatalogue, PlaceableInfo, TilePoint, WorldView } from '@agent-village/protocol';
import { WorldState } from '../game/world-state.js';
import { EditorController } from './editor-controller.js';

const CATALOGUE: PlaceableCatalogue = {
  placeables: [],
  grounds: [
    { id: 'grass', label: 'grass', farmland: false, unpaintable: false },
    { id: 'sand', label: 'sand', farmland: false, unpaintable: false },
    { id: 'road', label: 'road', farmland: false, unpaintable: true },
    { id: 'tilled_soil', label: 'tilled soil', farmland: true, unpaintable: true },
  ],
};

const VIEW: WorldView = {
  seed: 't',
  width: 40,
  height: 40,
  timeMs: 0,
  dayPhase: 'day',
  ground: Array<string>(1600).fill('grass'),
  water: Array<number>(1600).fill(0),
  weather: 'clear',
  weatherHeld: false,
  features: [],
  animals: [],
  villagers: [],
  featureKinds: [],
  centre: { x: 20, y: 20 },
};

/** A bridge that only knows about painting: the rest of the editor's calls are never made here. */
class PaintingBridge {
  painted: { ground: string; tiles: TilePoint[]; continuing: boolean }[] = [];
  asked: { ground: string; at: TilePoint }[] = [];
  placeCalls = 0;
  depth = 0;
  checkReply: EditReply = { ok: true, summary: 'It can be painted.' };
  paintReplies: EditReply[] = [];
  async getPlaceables(): Promise<PlaceableCatalogue> {
    return CATALOGUE;
  }
  onPlaceablesChanged(): () => void {
    return () => undefined;
  }
  async getUndoState() {
    return { depth: this.depth, next: this.depth > 0 ? 'the ground you painted' : null };
  }
  async previewGround(ground: string, at: TilePoint): Promise<EditReply> {
    this.asked.push({ ground, at });
    return this.checkReply;
  }
  async paintGround(ground: string, tiles: readonly TilePoint[], continuing: boolean): Promise<EditReply> {
    this.painted.push({ ground, tiles: [...tiles], continuing });
    if (!continuing) this.depth++;
    return this.paintReplies.shift() ?? { ok: true, summary: 'Painted.' };
  }
  async placeThing(): Promise<never> {
    this.placeCalls++;
    throw new Error('painting must not place things');
  }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function painter() {
  const bridge = new PaintingBridge();
  const world = new WorldState(() => 0);
  world.load(VIEW);
  const notices: { text: string; tone: string }[] = [];
  const controller = new EditorController({ bridge: bridge as unknown as EditorBridge, world, notify: (text, tone) => notices.push({ text, tone }) });
  await controller.connect();
  controller.setActive(true);
  return { bridge, controller, notices };
}

const tiles = (call: { tiles: TilePoint[] } | undefined): string => (call?.tiles ?? []).map((t) => `${t.x},${t.y}`).join(' ');

describe('the Ground group in the palette', () => {
  it('offers the paintable grounds after the things to place, and not roads or tilled soil', async () => {
    const { controller } = await painter();
    const entries: readonly PlaceableInfo[] = controller.snapshot().catalogue;
    expect(entries.map((e) => e.id)).toEqual(['ground:grass', 'ground:sand']);
    expect(entries.every((e) => e.category === 'ground')).toBe(true);
  });

  it('choosing a ground turns Place on and makes a press draw rather than click', async () => {
    const { controller } = await painter();
    expect(controller.drawsByDragging).toBe(false);
    controller.chooseEntry('ground:sand');
    expect(controller.tool).toBe('place');
    expect(controller.drawsByDragging).toBe(true);
  });
});

describe('painting a stroke', () => {
  it('paints one tile for a press and release on it, as a new undo step', async () => {
    const { controller, bridge } = await painter();
    controller.chooseEntry('ground:sand');
    controller.drawStart({ x: 5, y: 5 });
    controller.drawEnd({ x: 5, y: 5 });
    await flush();
    expect(bridge.painted).toEqual([{ ground: 'sand', tiles: [{ x: 5, y: 5 }], continuing: false }]);
    expect(controller.snapshot().undoDepth).toBe(1);
    expect(controller.isDrawing).toBe(false);
  });

  it('joins samples with a line, so a fast drag leaves no gap, and continues the same undo step', async () => {
    const { controller, bridge } = await painter();
    controller.chooseEntry('ground:grass');
    controller.drawStart({ x: 2, y: 2 });
    controller.drawMove({ x: 6, y: 2 });
    controller.drawMove({ x: 6, y: 5 });
    expect(controller.isDrawing).toBe(true);
    controller.drawEnd({ x: 6, y: 5 });
    await flush();
    expect(bridge.painted.map((call) => call.continuing)).toEqual([false, true, true]);
    expect(bridge.painted.map(tiles)).toEqual(['2,2', '3,2 4,2 5,2 6,2', '6,3 6,4 6,5']);
    expect(controller.snapshot().undoDepth).toBe(1);
  });

  it('paints a tile once however often the pointer passes it', async () => {
    const { controller, bridge } = await painter();
    controller.chooseEntry('ground:grass');
    controller.drawStart({ x: 0, y: 0 });
    controller.drawMove({ x: 2, y: 0 });
    controller.drawMove({ x: 0, y: 0 });
    controller.drawMove({ x: 0, y: 0 });
    controller.drawEnd({ x: 0, y: 0 });
    await flush();
    expect(bridge.painted.flatMap((call) => call.tiles)).toHaveLength(3);
  });

  it('follows the tile under a still pointer when the map scrolls beneath it', async () => {
    const { controller, bridge } = await painter();
    controller.chooseEntry('ground:grass');
    controller.drawStart({ x: 1, y: 1 });
    controller.hover({ x: 3, y: 1 }, undefined);
    controller.drawEnd({ x: 3, y: 1 });
    await flush();
    expect(bridge.painted.flatMap((call) => call.tiles).map((t) => `${t.x},${t.y}`)).toEqual(['1,1', '2,1', '3,1']);
  });

  it('starts a new undo step with the next stroke', async () => {
    const { controller, bridge } = await painter();
    controller.chooseEntry('ground:grass');
    controller.drawStart({ x: 0, y: 0 });
    controller.drawEnd({ x: 0, y: 0 });
    controller.drawStart({ x: 9, y: 9 });
    controller.drawEnd({ x: 9, y: 9 });
    await flush();
    expect(bridge.painted.map((call) => call.continuing)).toEqual([false, false]);
    expect(controller.snapshot().undoDepth).toBe(2);
  });

  it('ends the stroke on Esc and keeps what was painted', async () => {
    const { controller, bridge } = await painter();
    controller.chooseEntry('ground:grass');
    controller.drawStart({ x: 0, y: 0 });
    controller.drawMove({ x: 2, y: 0 });
    controller.cancelDraw();
    await flush();
    expect(controller.isDrawing).toBe(false);
    expect(bridge.painted.flatMap((call) => call.tiles)).toHaveLength(3);
    controller.drawMove({ x: 8, y: 0 });
    await flush();
    expect(bridge.painted).toHaveLength(2);
  });

  it('never places things, and a plain click does nothing', async () => {
    const { controller, bridge } = await painter();
    controller.chooseEntry('ground:grass');
    controller.placeAt({ x: 4, y: 4 });
    await flush();
    expect(bridge.painted).toEqual([]);
    expect(bridge.placeCalls).toBe(0);
  });

  it('says nothing for paint that worked, and shows a stroke\'s first refusal once', async () => {
    const { controller, bridge, notices } = await painter();
    bridge.paintReplies = [{ ok: true, summary: 'Painted 1 tile.' }];
    controller.chooseEntry('ground:grass');
    controller.drawStart({ x: 0, y: 0 });
    controller.drawEnd({ x: 0, y: 0 });
    await flush();
    expect(notices).toEqual([]);
    bridge.paintReplies = [
      { ok: false, reason: 'The ground under water cannot be repainted.' },
      { ok: false, reason: 'The ground under water cannot be repainted.' },
    ];
    controller.drawStart({ x: 5, y: 5 });
    controller.drawMove({ x: 7, y: 5 });
    controller.drawEnd({ x: 7, y: 5 });
    await flush();
    expect(notices).toEqual([{ text: 'The ground under water cannot be repainted.', tone: 'refusal' }]);
  });

  it('puts a stroke away first and the chosen ground after', async () => {
    const { controller } = await painter();
    controller.chooseEntry('ground:grass');
    controller.drawStart({ x: 0, y: 0 });
    expect(controller.dropEntry()).toBe(true);
    expect(controller.isDrawing).toBe(false);
    expect(controller.dropEntry()).toBe(true);
    expect(controller.chosen).toBeUndefined();
  });
});

describe('the ground ghost and the status line', () => {
  it('washes the tile under the pointer, with no features, and takes its colour from the simulation\'s answer', async () => {
    const { controller, bridge } = await painter();
    controller.chooseEntry('ground:sand');
    controller.hover({ x: 4, y: 6 }, undefined);
    await flush();
    expect(bridge.asked).toEqual([{ ground: 'sand', at: { x: 4, y: 6 } }]);
    expect(controller.ghost()).toMatchObject({ features: [], tiles: [{ x: 4, y: 6 }], state: 'allowed' });
    bridge.checkReply = { ok: false, reason: 'The ground under a road cannot be repainted.' };
    controller.hover({ x: 5, y: 6 }, undefined);
    await flush();
    expect(controller.ghost()).toMatchObject({ tiles: [{ x: 5, y: 6 }], state: 'refused' });
    expect(controller.snapshot()).toMatchObject({ status: 'The ground under a road cannot be repainted.', tone: 'refusal' });
  });

  it('asks again about the same tile only after the world changed, not every frame', async () => {
    const { controller, bridge } = await painter();
    controller.chooseEntry('ground:sand');
    controller.hover({ x: 4, y: 6 }, undefined);
    controller.hover({ x: 4, y: 6 }, undefined);
    await flush();
    expect(bridge.asked).toHaveLength(1);
    controller.invalidate();
    controller.hover({ x: 4, y: 6 }, undefined);
    await flush();
    expect(bridge.asked).toHaveLength(2);
  });

  it('says that painting is at once and the build choices do not apply while a ground is chosen', async () => {
    const { controller } = await painter();
    controller.chooseEntry('ground:grass');
    const { status, tone } = controller.snapshot();
    expect(tone).toBe('normal');
    expect(status).toContain('paint');
    expect(status).toContain('always at once');
    expect(status).toContain('build choices do not apply');
  });
});
