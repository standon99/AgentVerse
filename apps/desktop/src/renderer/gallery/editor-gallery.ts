import type { EditorBridge, TilePoint, WorldFeature } from '@agent-village/protocol';
import { InMemoryDocumentStore, type Scheduler } from '../../core/ports.js';
import { EditorService } from '../../core/world/editor-service.js';
import { WorldService } from '../../core/world/world-service.js';
import { EditorController } from '../editor/editor-controller.js';
import { Camera } from '../game/camera.js';
import { tileCentre } from '../game/world-geometry.js';
import { WorldState } from '../game/world-state.js';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import type { VillageArt } from '../art/village-art.js';
import { VillageScene } from '../scene/village-scene.js';
import { el } from '../ui/dom.js';
import { EditorButton } from '../ui/editor-button.js';
import { EditorPanel } from '../ui/editor-panel.js';
import { InlineConfirm } from '../ui/inline-confirm.js';
import { PaletteArt } from '../ui/palette-art.js';
import { TownHallButton } from '../ui/town-hall-button.js';

/** A scheduler that never fires: the gallery's world stands still. */
const STILL: Scheduler = { schedule: () => () => undefined };

/** The editor over a real world, but with nothing moving: what the gallery's panes read from. */
class GalleryEditor {
  readonly world = new WorldState(() => 0);

  private constructor(
    readonly service: WorldService,
    readonly editor: EditorService,
  ) {}

  static async create(withCustom: boolean): Promise<GalleryEditor> {
    const service = new WorldService({ store: new InMemoryDocumentStore(), scheduler: STILL, now: () => 0, newSeed: () => 3, reportError: (m, e) => console.error(m, e), log: () => undefined });
    await service.start();
    service.setGameMode('creative');
    if (withCustom) {
      const kinds = [
        { id: 'custom:castle_tower', title: 'Castle tower', description: 'A round stone tower with a flag.', footprint: { w: 2, h: 2 }, blocksMovement: true },
        { id: 'custom:flag', title: 'Flag', description: 'A flag on a pole.', footprint: { w: 1, h: 1 }, blocksMovement: false },
      ];
      for (const kind of kinds) service.world.registerCustomKind({ ...kind, category: 'decoration', build: { instant: true } });
    }
    const gallery = new GalleryEditor(service, new EditorService(service));
    gallery.world.load(service.view());
    return gallery;
  }

  /** The editor's bridge, answering from the real core. */
  bridge(): EditorBridge {
    const editor = this.editor;
    return {
      getPlaceables: async () => editor.catalogue(),
      onPlaceablesChanged: (listener) => editor.onPlaceablesChanged(listener),
      previewPlacement: async (request) => editor.preview(request),
      placeThing: async (request) => editor.place(request),
      placeNatural: async (kind, at, variant) => editor.placeNatural(kind, at, variant),
      cancelPlacement: async (id) => editor.cancelPlacement(id),
      previewMove: async (from, to) => editor.previewMove(from, to),
      moveFeature: async (from, to) => editor.moveFeature(from, to),
      removeFeature: async (at) => editor.removeFeature(at),
      removeAnimal: async (id) => editor.removeAnimal(id),
      finishNow: async (placementId) => editor.finishNow(placementId),
      undoEdit: async () => editor.undo(),
      getUndoState: async () => editor.undoState(),
      previewGround: async (ground, at) => editor.previewGround(ground, at),
      paintGround: async (ground, tiles, continuing) => editor.paintGround(ground, tiles, continuing),
    };
  }

  /** A tile where a w by h footprint fits on open dry ground, for a believable allowed preview. */
  freeSpot(w: number, h: number, ground?: string): TilePoint {
    const map = this.service.world.map;
    for (let y = 3; y < map.height - h - 3; y++) {
      for (let x = 3; x < map.width - w - 3; x++) {
        let free = true;
        for (let dy = -1; dy <= h && free; dy++) for (let dx = -1; dx <= w && free; dx++) free = !map.featureAt(x + dx, y + dy) && map.waterAt(x + dx, y + dy) === 0;
        if (free && (ground === undefined || map.groundAt(x, y) === ground)) return { x, y };
      }
    }
    return { x: 3, y: 3 };
  }

  /** A tile of water, to show a refusal in the simulation's words. */
  waterTile(): TilePoint {
    const map = this.service.world.map;
    for (let y = 0; y < map.height; y++) for (let x = 0; x < map.width; x++) if (map.waterAt(x, y) > 0) return { x, y };
    return { x: 0, y: 0 };
  }

  firstFeature(kind: string): WorldFeature | undefined {
    return [...this.world.features()].find((f) => f.kind === kind);
  }
}

/** Everything the gallery needs to lay out the map editor: panes in each state, the button and the confirm. */
export class EditorGallery {
  private constructor(
    private readonly plain: GalleryEditor,
    private readonly custom: GalleryEditor,
    private readonly art: VillageArt,
    private readonly icons = new PaletteArt(art),
  ) {}

  static async create(art: VillageArt): Promise<EditorGallery> {
    return new EditorGallery(await GalleryEditor.create(false), await GalleryEditor.create(true), art);
  }

  /** The captions and builders of the editor's cells; each fills a stage with a pane in one state. */
  cells(commands: CommandRegistry<VillageCommands>): readonly { caption: string; height: number; fill: (stage: HTMLElement) => void }[] {
    const pane = async (source: GalleryEditor, stage: HTMLElement, set: (editor: EditorController) => void | Promise<void>): Promise<void> => {
      const controller = new EditorController({ bridge: source.bridge(), world: source.world, notify: () => undefined });
      await controller.connect();
      controller.setActive(true);
      const panel = new EditorPanel(stage, controller, this.icons, commands);
      await set(controller);
      // Let the previews the state asked for come back before the pane is first shown.
      await new Promise((resolve) => setTimeout(resolve, 0));
      panel.open();
    };
    const height = 680;
    return [
      { caption: 'Map editor: Select and move (default), "My things" empty', height, fill: (stage) => void pane(this.plain, stage, () => undefined) },
      {
        caption: 'Map editor: Place a hut, allowed, villagers build it',
        height,
        fill: (stage) =>
          void GalleryEditor.create(false).then((source) => {
            source.service.setGameMode('survival');
            source.world.load(source.service.view());
            return pane(source, stage, (editor) => {
              editor.chooseEntry('hut');
              editor.hover(source.freeSpot(2, 2), undefined);
            });
          }),
      },
      {
        caption: 'Map editor: Place, not allowed (the simulation says why)',
        height,
        fill: (stage) =>
          void pane(this.plain, stage, (editor) => {
            editor.chooseEntry('hut');
            editor.hover(this.plain.waterTile(), undefined);
          }),
      },
      {
        caption: 'Map editor: Place a signpost in open grass, with advice',
        height,
        fill: (stage) =>
          void pane(this.plain, stage, async (editor) => {
            const at = this.plain.freeSpot(1, 1, 'grass');
            editor.chooseEntry('signpost');
            editor.hover(at, undefined);
            const scene = await VillageScene.create(stage, this.art, this.plain.world);
            const camera = new Camera(2);
            // Leave the signpost visible in the strip to the left of the pane.
            camera.centerOn(tileCentre(at.x, at.y), 88, stage.clientHeight);
            scene.applyCamera(camera);
            scene.editor.setGhost(editor.ghost(), 0, true);
            scene.render();
          }),
      },
      {
        caption: 'Map editor: a wall can be a line or a ring',
        height,
        fill: (stage) =>
          void pane(this.plain, stage, (editor) => {
            editor.chooseEntry('wall');
            editor.setShape('perimeter');
            const at = this.plain.freeSpot(3, 3);
            editor.hover(at, undefined);
          }),
      },
      {
        caption: 'Map editor: Erase, over a tree',
        height,
        fill: (stage) =>
          void pane(this.plain, stage, (editor) => {
            editor.setTool('erase');
            const tree = this.plain.firstFeature('tree');
            if (tree) editor.hover({ x: tree.x, y: tree.y }, tree);
          }),
      },
      {
        caption: 'Map editor: "My things" with custom pieces, one without art',
        height,
        fill: (stage) => void pane(this.custom, stage, (editor) => editor.chooseEntry('custom:castle_tower')),
      },
    ];
  }

  /** The two corner buttons, one with the editor open, and the small question before removing a building. */
  controlsCell(commands: CommandRegistry<VillageCommands>): (stage: HTMLElement) => void {
    return (stage) => {
      const row = el('div', { className: 'corner-buttons' });
      stage.append(row);
      new TownHallButton(row, commands);
      new EditorButton(row, commands);
      const open = el('div', { className: 'corner-buttons gallery-second-row' });
      stage.append(open);
      new TownHallButton(open, commands);
      new EditorButton(open, commands).setOpen(true);
      const confirm = new InlineConfirm(stage);
      confirm.open({ x: 240, y: 170 }, 'Remove the hut?', [
        { label: 'Remove', kind: 'danger', run: () => undefined },
        { label: 'Keep', kind: 'plain', run: () => undefined },
      ]);
    };
  }
}
