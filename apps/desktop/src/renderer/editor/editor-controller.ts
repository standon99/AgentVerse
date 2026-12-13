import type {
  EditorBridge,
  EditorPlacement,
  EditReply,
  FeatureKindInfo,
  GameMode,
  PlaceableCatalogue,
  PlaceableInfo,
  PlacementMode,
  PlacementPreviewReply,
  ResourceCounts,
  TilePoint,
  WorldFeature,
} from '@agentverse/protocol';
import { FEATURE_VARIANT_LIMIT } from '@agentverse/sim';
import { CREATIVE_ONLY_NOTE, describePreview, formatCost, groupOf, isCreativeOnly } from './editor-format.js';
import type { Ghost, GhostState, Highlight } from './ghost.js';
import { groundEntries, isGroundEntry } from './ground-entries.js';
import { extendStroke, startStroke, type Stroke } from './ground-stroke.js';
import { LatestGate } from './latest-gate.js';
import { dropTopLeft, footprintTiles, isDrawn, laysByStroke, placementFor, placementKey, rectTiles } from './placement-geometry.js';

export type EditorTool = 'select' | 'place' | 'erase';
export type StatusTone = 'normal' | 'refusal';

interface EditorStatus {
  readonly text: string;
  readonly tone: StatusTone;
  readonly advice?: readonly string[] | undefined;
}

/** The slice of the view's world the editor reads. */
export interface EditorWorld {
  featureAt(x: number, y: number): WorldFeature | undefined;
  kind(id: string): FeatureKindInfo | undefined;
  inBounds(x: number, y: number): boolean;
  /** Teaches the view about kinds that appeared after it loaded (the user's own). */
  learnKinds(kinds: readonly FeatureKindInfo[]): void;
  /** How many construction sites are open. */
  siteCount(): number;
  /** How many open sites share one placement. */
  siteCountOf(placementId: string): number;
  /** The world's game mode. */
  readonly gameMode: GameMode;
  /** The village's wood and stone. */
  readonly resources: ResourceCounts;
  /** What a site still needs, or null. */
  siteStatus(featureId: string): string | null;
}

export interface EditorDeps {
  readonly bridge: EditorBridge;
  readonly world: EditorWorld;
  /** A short notice for the user: what happened, or the simulation's reason it did not. */
  readonly notify: (text: string, tone: 'info' | 'refusal') => void;
  /** Whether fingers are being used, so the status line does not name keys and buttons that are not there. */
  readonly touch?: () => boolean;
}

/** A feature being carried: how it was gripped, where it would land and whether that is allowed. */
export interface Grab {
  readonly feature: WorldFeature;
  /** The tile of the footprint it was picked up by, relative to its top-left tile. */
  readonly grip: TilePoint;
  readonly target: TilePoint;
  /** Undefined while the simulation has not yet answered for this target. */
  readonly allowed: boolean | undefined;
  readonly reason: string | undefined;
  /** `held` follows the pointer; `dropping` waits for the answer; `returning` goes back to where it was. */
  readonly phase: 'held' | 'dropping' | 'returning';
}

/** What the erase tool is waiting to be told. */
export interface EraseConfirm {
  readonly feature: WorldFeature;
  readonly label: string;
  /** Other open sites of the same build, so the whole build can be cancelled. 0 when it is alone or not a site. */
  readonly siblings: number;
}

export interface EditorSnapshot {
  readonly active: boolean;
  readonly tool: EditorTool;
  readonly entryId: string | undefined;
  /** How the chosen thing is being placed (a wall can be a line or a ring). */
  readonly mode: PlacementMode | undefined;
  /** The world's game mode: survival builds through villagers, creative places at once. */
  readonly gameMode: GameMode;
  readonly resources: ResourceCounts;
  readonly catalogue: readonly PlaceableInfo[];
  readonly status: string;
  readonly advice: readonly string[] | undefined;
  readonly tone: StatusTone;
  readonly undoDepth: number;
  readonly undoNext: string | null;
  readonly openSites: number;
}

/** Kinds that feed the water cycle: moving or removing them from the map editor would dry up a stream. */
function isSpring(kind: FeatureKindInfo | undefined): boolean {
  return kind?.tags.includes('water_source') === true || kind?.tags.includes('spring') === true;
}

/** Painting ground by dragging: the stroke under way, how many calls it has sent and whether a refusal was shown. */
interface PaintStroke {
  readonly stroke: Stroke;
  calls: number;
  refusalShown: boolean;
}

/** Laying a freehand run of one-tile pieces: the stroke under way and the tiles in the order they were drawn. */
interface LayStroke {
  readonly stroke: Stroke;
  readonly tiles: TilePoint[];
}

const groundKey = (ground: string, tile: TilePoint): string => `${ground}|${tile.x},${tile.y}`;

/**
 * The map editor's behaviour, apart from any drawing or input: which tool and palette entry are
 * chosen, what the cursor would do, previews (asked only when the tile under the cursor changes,
 * stale answers dropped), placing, drawing runs and areas, lifting and moving features, erasing
 * with a confirm for buildings, and undo. The scene draws what `ghost()` and `highlight()` say;
 * the simulation makes every decision, and its words are what the status line shows.
 */
export class EditorController {
  private activeValue = false;
  private baseTool: 'select' | 'erase' = 'select';
  private entry: PlaceableInfo | undefined;
  private naturalVariant = FEATURE_VARIANT_LIMIT - 1;
  private shape: PlacementMode | undefined;
  private catalogueValue: readonly PlaceableInfo[] = [];
  private cursor: TilePoint | undefined;
  private hovered: WorldFeature | undefined;
  private drawing: { start: TilePoint; end: TilePoint } | undefined;
  /** Freehand run of one-tile pieces (road, fence, wall); set instead of `drawing` when the piece lays by stroke. */
  private layStroke: LayStroke | undefined;
  private grabValue: Grab | undefined;
  private confirmValue: EraseConfirm | undefined;
  private preview: { readonly key: string; readonly reply: PlacementPreviewReply } | undefined;
  private lastPlacementState: GhostState = 'allowed';
  private lastMoveAllowed = true;
  private paintStroke: PaintStroke | undefined;
  /** Paint calls go one after another, so a stroke's tiles reach the simulation in the order they were drawn. */
  private paintQueue: Promise<void> = Promise.resolve();
  private groundPreview: { readonly key: string; readonly reply: EditReply } | undefined;
  private lastGroundState: GhostState = 'allowed';
  private undoDepth = 0;
  private undoNext: string | null = null;
  private openSites = 0;
  private lastGameMode: GameMode | undefined;
  private busy = false;
  private readonly listeners = new Set<() => void>();
  private readonly previews: LatestGate<EditorPlacement, PlacementPreviewReply>;
  private readonly moves: LatestGate<{ readonly from: TilePoint; readonly to: TilePoint }, EditReply>;
  private readonly groundPreviews: LatestGate<{ readonly ground: string; readonly at: TilePoint }, EditReply>;
  private unsubscribe: (() => void) | undefined;

  constructor(private readonly deps: EditorDeps) {
    this.previews = new LatestGate(
      (request) => deps.bridge.previewPlacement(request),
      placementKey,
      (request, reply) => {
        this.preview = { key: placementKey(request), reply };
        this.lastPlacementState = !reply.ok ? 'refused' : reply.advice?.length ? 'caution' : 'allowed';
        this.emit();
      },
      (error) => console.error('Could not preview the placement', error),
    );
    this.moves = new LatestGate(
      ({ from, to }) => deps.bridge.previewMove(from, to),
      ({ from, to }) => `${from.x},${from.y}>${to.x},${to.y}`,
      ({ to }, reply) => {
        const grab = this.grabValue;
        if (!grab || grab.phase !== 'held' || grab.target.x !== to.x || grab.target.y !== to.y) return;
        this.lastMoveAllowed = reply.ok;
        this.grabValue = { ...grab, allowed: reply.ok, reason: reply.ok ? undefined : reply.reason };
        this.emit();
      },
      (error) => console.error('Could not preview the move', error),
    );
    this.groundPreviews = new LatestGate(
      ({ ground, at }) => deps.bridge.previewGround(ground, at),
      ({ ground, at }) => groundKey(ground, at),
      ({ ground, at }, reply) => {
        this.groundPreview = { key: groundKey(ground, at), reply };
        this.lastGroundState = reply.ok ? 'allowed' : 'refused';
        this.emit();
      },
      (error) => console.error('Could not preview the painting', error),
    );
  }

  /** Loads the catalogue and follows its changes. */
  async connect(): Promise<void> {
    this.unsubscribe = this.deps.bridge.onPlaceablesChanged((catalogue) => this.setCatalogue(catalogue));
    this.setCatalogue(await this.deps.bridge.getPlaceables());
    await this.refreshUndo();
  }

  disconnect(): void {
    this.unsubscribe?.();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ---- State ---------------------------------------------------------------------------------

  get active(): boolean {
    return this.activeValue;
  }

  get tool(): EditorTool {
    return this.entry ? 'place' : this.baseTool;
  }

  get chosen(): PlaceableInfo | undefined {
    return this.entry;
  }

  /** How the chosen thing is placed now. */
  get mode(): PlacementMode | undefined {
    return this.entry ? (this.shape ?? this.entry.modes[0]) : undefined;
  }

  get grab(): Grab | undefined {
    return this.grabValue;
  }

  get pendingErase(): EraseConfirm | undefined {
    return this.confirmValue;
  }

  /** Whether a press with the main button starts drawing a run or area, or painting ground. */
  get drawsByDragging(): boolean {
    const mode = this.mode;
    return this.activeValue && this.tool === 'place' && (isGroundEntry(this.entry) || (mode !== undefined && isDrawn(mode)));
  }

  get isDrawing(): boolean {
    return this.drawing !== undefined || this.layStroke !== undefined || this.paintStroke !== undefined;
  }

  snapshot(): EditorSnapshot {
    const { text, tone, advice } = this.status();
    return {
      active: this.activeValue,
      tool: this.tool,
      entryId: this.entry?.id,
      mode: this.mode,
      gameMode: this.deps.world.gameMode,
      resources: this.deps.world.resources,
      catalogue: this.catalogueValue,
      status: text,
      advice,
      tone,
      undoDepth: this.undoDepth,
      undoNext: this.undoNext,
      openSites: this.openSites,
    };
  }

  // ---- Choosing ------------------------------------------------------------------------------

  /** Opening the editor turns its tools on; closing it puts everything away. */
  setActive(active: boolean): void {
    if (active === this.activeValue) return;
    this.activeValue = active;
    if (!active) this.reset();
    this.emit();
  }

  /** Picks a palette entry; picking the one already chosen puts it away. */
  chooseEntry(id: string): void {
    const entry = this.catalogueValue.find((p) => p.id === id);
    if (!entry) return;
    if (isCreativeOnly(groupOf(entry), this.deps.world.gameMode)) {
      this.deps.notify(CREATIVE_ONLY_NOTE, 'refusal');
      return;
    }
    if (this.entry?.id === id) {
      this.dropEntry();
      return;
    }
    this.reset();
    this.entry = entry;
    if (entry.natural) this.advanceVariant();
    this.shape = entry.modes[0];
    this.emit();
  }

  /** Puts the chosen thing away, back to the select or erase tool. */
  dropEntry(): boolean {
    if (this.drawing || this.layStroke || this.paintStroke) {
      this.cancelDraw();
      return true;
    }
    if (!this.entry) return false;
    this.reset();
    this.emit();
    return true;
  }

  setTool(tool: EditorTool): void {
    if (tool === 'place') {
      // Place is on whenever something is chosen; there is nothing to place until then.
      this.emit();
      return;
    }
    this.reset();
    this.baseTool = tool;
    this.emit();
  }

  setShape(mode: PlacementMode): void {
    if (!this.entry?.modes.includes(mode)) return;
    this.cancelDraw();
    this.shape = mode;
    this.previews.reset();
    this.emit();
  }

  /**
   * The game mode, the village's stock or a site's status changed. A new mode changes every
   * answer (creative is free), so they are asked again; stock and statuses only change words.
   */
  gameChanged(): void {
    if (this.deps.world.gameMode !== this.lastGameMode) {
      this.lastGameMode = this.deps.world.gameMode;
      this.invalidate();
      return;
    }
    this.emit();
  }

  /** The world changed (a placement, a move, a growing tree, the game mode): answers about it may be out of date. */
  invalidate(): void {
    // A creative-only entry is put away when the world turns to survival.
    if (this.entry && isCreativeOnly(groupOf(this.entry), this.deps.world.gameMode)) this.reset();
    this.previews.reset();
    this.preview = undefined;
    this.groundPreviews.reset();
    this.groundPreview = undefined;
    this.openSites = this.deps.world.siteCount();
    this.emit();
  }

  // ---- The cursor ----------------------------------------------------------------------------

  /** Called every frame with the tile under the pointer and the feature drawn there. Cheap when nothing changed. */
  hover(tile: TilePoint | undefined, feature: WorldFeature | undefined): void {
    if (!this.activeValue) return;
    const sameTile = tile?.x === this.cursor?.x && tile?.y === this.cursor?.y;
    const sameFeature = feature?.id === this.hovered?.id;
    this.cursor = tile;
    this.hovered = feature;
    if (this.drawing && tile) this.drawing.end = tile;
    // The map scrolls under a still pointer near the edge: the stroke follows the tile under it.
    if (this.layStroke && tile) this.extendLay(tile);
    if (this.paintStroke && tile) this.paintTo(tile);
    if (this.grabValue?.phase === 'held') return;
    if (this.tool === 'place' && this.entry && tile) {
      if (isGroundEntry(this.entry)) this.groundPreviews.ask({ ground: this.entry.ground, at: tile });
      else this.previews.ask(this.currentRequest(tile));
    }
    if (!sameTile || !sameFeature) this.emit();
  }

  // ---- Placing -------------------------------------------------------------------------------

  /** A click that places a single thing (or a one-tile run) at the cursor. */
  placeAt(tile: TilePoint): void {
    const entry = this.entry;
    if (!entry || this.drawing || this.drawsByDragging) return;
    void this.place(this.requestFor(entry, tile, tile));
  }

  drawStart(tile: TilePoint): void {
    if (!this.entry || !this.drawsByDragging) return;
    if (isGroundEntry(this.entry)) {
      this.startPainting(this.entry.ground, tile);
      return;
    }
    if (laysByStroke(this.entry, this.mode ?? 'single')) {
      const { stroke, tiles } = startStroke(tile);
      this.layStroke = { stroke, tiles: [...tiles] };
      this.emit();
      return;
    }
    this.drawing = { start: tile, end: tile };
    this.emit();
  }

  drawMove(tile: TilePoint): void {
    if (this.paintStroke) this.paintTo(tile);
    else if (this.layStroke) this.extendLay(tile);
    else if (this.drawing) this.drawing.end = tile;
  }

  /** Released: places what was drawn, or ends the painting stroke. */
  drawEnd(tile: TilePoint): void {
    if (this.paintStroke) {
      this.paintTo(tile);
      this.finishPainting();
      return;
    }
    if (this.layStroke) {
      this.extendLay(tile);
      const entry = this.entry;
      const tiles = this.layStroke.tiles;
      this.layStroke = undefined;
      if (entry && tiles.length > 0) void this.place({ placeable: entry.id, along: tiles });
      else this.emit();
      return;
    }
    const entry = this.entry;
    const drawing = this.drawing;
    if (!entry || !drawing) return;
    this.drawing = undefined;
    void this.place(this.requestFor(entry, drawing.start, tile));
  }

  /** Called off (Esc / right-click): a freehand run is discarded; painted ground stays as one undo. */
  cancelDraw(): void {
    if (this.paintStroke) {
      this.finishPainting();
      return;
    }
    if (this.layStroke) {
      this.layStroke = undefined;
      this.emit();
      return;
    }
    if (!this.drawing) return;
    this.drawing = undefined;
    this.emit();
  }

  /** Extends a freehand run to the tile under the pointer, filling gaps so a fast drag leaves no holes. */
  private extendLay(tile: TilePoint): void {
    const laying = this.layStroke;
    if (!laying) return;
    const fresh = extendStroke(laying.stroke, tile);
    if (fresh.length === 0) return;
    laying.tiles.push(...fresh);
    this.emit();
  }

  // ---- Painting ground -----------------------------------------------------------------------

  /** A press with a ground chosen paints its tile at once and starts a stroke. */
  private startPainting(ground: string, tile: TilePoint): void {
    const { stroke, tiles } = startStroke(tile);
    this.paintStroke = { stroke, calls: 0, refusalShown: false };
    this.sendPaint(this.paintStroke, ground, tiles);
    this.emit();
  }

  /** The pointer reached a tile: paints every tile of the line from the last one, so a fast drag leaves no gap. */
  private paintTo(tile: TilePoint): void {
    const entry = this.entry;
    const painting = this.paintStroke;
    if (!painting || !isGroundEntry(entry)) return;
    const tiles = extendStroke(painting.stroke, tile);
    if (tiles.length > 0) this.sendPaint(painting, entry.ground, tiles);
  }

  /**
   * Sends tiles to be painted after those sent before. Only the first call of a stroke starts a
   * new undo step; the rest join it. Painting says nothing on success (the map shows it); the first
   * refusal of a stroke is shown once, so dragging over water does not fill the screen with notices.
   */
  private sendPaint(painting: PaintStroke, ground: string, tiles: readonly TilePoint[]): void {
    const continuing = painting.calls > 0;
    painting.calls++;
    this.paintQueue = this.paintQueue.then(async () => {
      try {
        const reply = await this.deps.bridge.paintGround(ground, tiles, continuing);
        if (!reply.ok && !painting.refusalShown) {
          painting.refusalShown = true;
          this.deps.notify(reply.reason, 'refusal');
        }
      } catch (error) {
        console.error('Could not paint the ground', error);
      }
    });
  }

  /** The stroke is over: once its last tiles are painted, the undo state and previews are brought up to date. */
  private finishPainting(): void {
    this.paintStroke = undefined;
    this.paintQueue = this.paintQueue.then(async () => {
      try {
        await this.refreshUndo();
      } catch (error) {
        console.error('Could not read the undo state', error);
      } finally {
        this.invalidate();
      }
    });
    this.emit();
  }

  private async place(request: EditorPlacement): Promise<void> {
    const entry = this.entry;
    if (!entry || this.busy) return;
    this.busy = true;
    const variant = this.naturalVariant;
    try {
      const reply = entry.natural && request.at ? await this.deps.bridge.placeNatural(entry.id, request.at, variant) : await this.deps.bridge.placeThing(request);
      if (reply.ok) {
        if (entry.natural && this.naturalVariant === variant) this.advanceVariant();
        this.deps.notify(reply.summary, 'info');
      } else this.deps.notify(reply.reason, 'refusal');
      await this.refreshUndo();
    } catch (error) {
      console.error('Could not place the thing', error);
    } finally {
      this.busy = false;
      this.invalidate();
    }
  }

  private advanceVariant(): void {
    this.naturalVariant = (this.naturalVariant + 1) % FEATURE_VARIANT_LIMIT;
  }

  private requestFor(entry: PlaceableInfo, start: TilePoint, end: TilePoint): EditorPlacement {
    return placementFor(entry, this.mode ?? 'single', start, end);
  }

  private currentRequest(cursor: TilePoint): EditorPlacement {
    const entry = this.entry as PlaceableInfo;
    if (this.layStroke) return { placeable: entry.id, along: this.layStroke.tiles };
    return this.drawing ? this.requestFor(entry, this.drawing.start, this.drawing.end) : this.requestFor(entry, cursor, cursor);
  }

  // ---- Moving --------------------------------------------------------------------------------

  /** Whether a feature may be picked up here. Says why not when it may not. */
  canGrab(feature: WorldFeature): boolean {
    return this.activeValue && this.tool === 'select' && !isSpring(this.deps.world.kind(feature.kind));
  }

  grabStart(feature: WorldFeature, gripTile: TilePoint): boolean {
    if (!this.canGrab(feature) || this.grabValue) return false;
    this.cancelDraw();
    this.confirmValue = undefined;
    this.lastMoveAllowed = true;
    this.grabValue = {
      feature,
      grip: { x: Math.max(0, Math.min((feature.w ?? 1) - 1, gripTile.x - feature.x)), y: Math.max(0, Math.min((feature.h ?? 1) - 1, gripTile.y - feature.y)) },
      target: { x: feature.x, y: feature.y },
      allowed: true,
      reason: undefined,
      phase: 'held',
    };
    this.emit();
    return true;
  }

  grabMove(cursor: TilePoint): void {
    const grab = this.grabValue;
    if (!grab || grab.phase !== 'held') return;
    const target = dropTopLeft(cursor, grab.grip);
    if (target.x === grab.target.x && target.y === grab.target.y) return;
    const home = target.x === grab.feature.x && target.y === grab.feature.y;
    // Asked only when the tile under the cursor changes; until it answers, the last verdict stands.
    this.grabValue = { ...grab, target, allowed: home ? true : this.lastMoveAllowed, reason: undefined };
    if (!home) this.moves.ask({ from: { x: grab.feature.x, y: grab.feature.y }, to: target });
    this.emit();
  }

  /** Released over a tile: asks the simulation to move it, and goes back where it was if it will not. */
  grabDrop(cursor: TilePoint | undefined): void {
    const grab = this.grabValue;
    if (!grab || grab.phase !== 'held') return;
    const target = cursor ? dropTopLeft(cursor, grab.grip) : grab.target;
    if (!cursor || (target.x === grab.feature.x && target.y === grab.feature.y)) {
      this.grabValue = { ...grab, target: { x: grab.feature.x, y: grab.feature.y }, phase: 'returning' };
      this.emit();
      return;
    }
    this.grabValue = { ...grab, target, phase: 'dropping' };
    this.emit();
    this.deps.bridge
      .moveFeature({ x: grab.feature.x, y: grab.feature.y }, target)
      .then(async (reply) => {
        if (reply.ok) {
          this.grabValue = undefined;
          await this.refreshUndo();
        } else {
          this.deps.notify(reply.reason, 'refusal');
          const current = this.grabValue;
          if (current) this.grabValue = { ...current, target: { x: grab.feature.x, y: grab.feature.y }, allowed: false, reason: reply.reason, phase: 'returning' };
        }
      })
      .catch((error: unknown) => {
        console.error('Could not move the feature', error);
        this.grabValue = undefined;
      })
      .finally(() => {
        this.moves.reset();
        this.invalidate();
      });
  }

  cancelGrab(): void {
    const grab = this.grabValue;
    if (!grab || grab.phase !== 'held') return;
    this.grabValue = { ...grab, target: { x: grab.feature.x, y: grab.feature.y }, phase: 'returning' };
    this.emit();
  }

  /** The view has finished showing the feature go back; the carry is over. */
  finishGrab(): void {
    if (this.grabValue?.phase !== 'returning') return;
    this.grabValue = undefined;
    this.emit();
  }

  // ---- Erasing -------------------------------------------------------------------------------

  /** A click with the eraser. Removes at once, or asks first for a building or a construction site. */
  erase(feature: WorldFeature): 'removed' | 'confirm' | 'refused' {
    if (!this.activeValue || this.tool !== 'erase') return 'refused';
    const kind = this.deps.world.kind(feature.kind);
    if (isSpring(kind)) {
      this.deps.notify('A spring feeds the streams; it cannot be removed from here.', 'refusal');
      return 'refused';
    }
    const label = this.labelOf(feature);
    const w = feature.w ?? 1;
    const h = feature.h ?? 1;
    const asks = feature.site !== undefined || kind?.tags.includes('building') === true || w * h >= 4;
    if (!asks) {
      void this.remove(feature);
      return 'removed';
    }
    const placementId = feature.site?.placementId;
    const siblings = placementId ? this.deps.world.siteCountOf(placementId) - 1 : 0;
    this.confirmValue = { feature, label, siblings: Math.max(0, siblings) };
    this.emit();
    return 'confirm';
  }

  /** Answers the confirm: remove this one, or (`whole`) cancel every site of its build. */
  confirmErase(whole: boolean): void {
    const confirm = this.confirmValue;
    this.confirmValue = undefined;
    this.emit();
    if (!confirm) return;
    const placementId = confirm.feature.site?.placementId;
    if (whole && placementId) void this.run(() => this.deps.bridge.cancelPlacement(placementId));
    else void this.remove(confirm.feature);
  }

  cancelErase(): boolean {
    if (!this.confirmValue) return false;
    this.confirmValue = undefined;
    this.emit();
    return true;
  }

  private remove(feature: WorldFeature): Promise<void> {
    return this.run(() => this.deps.bridge.removeFeature({ x: feature.x, y: feature.y }));
  }

  private async run(call: () => Promise<EditReply>): Promise<void> {
    try {
      const reply = await call();
      if (reply.ok) this.deps.notify(reply.summary, 'info');
      else this.deps.notify(reply.reason, 'refusal');
      await this.refreshUndo();
    } catch (error) {
      console.error('The edit failed', error);
    } finally {
      this.invalidate();
    }
  }

  /** A click with the eraser on an animal: takes it out of the world. */
  eraseAnimal(animalId: string): void {
    if (!this.activeValue || this.tool !== 'erase') return;
    void this.run(() => this.deps.bridge.removeAnimal(animalId));
  }

  // ---- Undo and finishing --------------------------------------------------------------------

  async undo(): Promise<void> {
    if (this.grabValue || this.drawing || this.layStroke || this.paintStroke) return;
    // A stroke just released may still be on its way to the simulation; undo comes after it.
    await this.paintQueue;
    try {
      const reply = await this.deps.bridge.undoEdit();
      if (reply.ok) {
        this.deps.notify(reply.partial ? `${reply.summary} ${reply.partial}` : reply.summary, 'info');
      } else {
        this.deps.notify(reply.reason, 'refusal');
      }
      await this.refreshUndo();
    } catch (error) {
      console.error('Could not undo', error);
    } finally {
      this.invalidate();
    }
  }

  /** Finishes every open construction site at once (Creative only; the core refuses it in Survival). */
  finishNow(): Promise<void> {
    return this.run(() => this.deps.bridge.finishNow());
  }

  private async refreshUndo(): Promise<void> {
    const state = await this.deps.bridge.getUndoState();
    this.undoDepth = state.depth;
    this.undoNext = state.next;
    this.emit();
  }

  // ---- What the scene draws ------------------------------------------------------------------

  /** The translucent preview under the cursor, or of the carried feature at its landing tile. */
  ghost(): Ghost | undefined {
    if (!this.activeValue) return undefined;
    const grab = this.grabValue;
    if (grab) {
      if (grab.phase === 'returning') return undefined;
      const moved: WorldFeature = { ...grab.feature, id: `ghost:${grab.feature.id}`, x: grab.target.x, y: grab.target.y };
      const state = (grab.allowed ?? this.lastMoveAllowed) ? 'allowed' : 'refused';
      const w = grab.feature.w ?? 1;
      const h = grab.feature.h ?? 1;
      return { key: `move|${grab.feature.id}|${grab.target.x},${grab.target.y}|${state}`, features: [moved], artOrigin: grab.feature, tiles: footprintTiles(grab.target, w, h), state };
    }
    const entry = this.entry;
    const cursor = this.cursor ?? this.layStroke?.tiles[this.layStroke.tiles.length - 1];
    if (this.tool !== 'place' || !entry || !cursor) return undefined;
    // A ground ghost is just the tile under the pointer, washed in the colour for allowed or refused.
    if (isGroundEntry(entry)) {
      const state = this.lastGroundState;
      return { key: `${groundKey(entry.ground, cursor)}|${state}`, features: [], tiles: [cursor], state };
    }
    const request = this.currentRequest(cursor);
    const key = placementKey(request);
    const reply = this.preview?.key === key ? this.preview.reply : undefined;
    // Until the simulation answers for this tile the ghost keeps its last colour, so it never flashes.
    const state = this.lastPlacementState;
    const tiles = reply?.ok ? reply.tiles : this.fallbackTiles(entry, request);
    // What each tile will really be (a gate in a wall run, a bridge in a road), once the simulation has said.
    const kinds = reply?.ok ? reply.tileKinds : undefined;
    const dam = reply?.ok ? reply.dam : undefined;
    const tileStates = this.ghostTileStates(reply, tiles, state);
    const features: WorldFeature[] = dam === undefined ? this.ghostFeatures(entry, request, tiles, kinds) : tiles.map((tile, index) => ({
      id: `ghost:${index}`, kind: 'dam', ...tile, damGroup: 'ghost:dam',
      dam: { axis: dam.axis, spillway: tile.x === dam.spillway.x && tile.y === dam.spillway.y },
    }));
    return {
      key: `${key}|${state}|${entry.natural ? this.naturalVariant : ''}|${tiles.length}|${kinds?.join(',') ?? ''}|${dam?.axis ?? ''}|${dam?.spillway.x ?? ''},${dam?.spillway.y ?? ''}|${tileStates?.join(',') ?? ''}`,
      features,
      tiles,
      state,
      ...(tileStates !== undefined ? { tileStates } : {}),
    };
  }

  /**
   * Per-tile outline colours for a stroke or rectangle. A freehand run carries `tileStates` from the
   * preview; a rectangle or ring gets one colour per tile from the overall reply.
   */
  private ghostTileStates(reply: PlacementPreviewReply | undefined, tiles: readonly TilePoint[], state: GhostState): GhostState[] | undefined {
    if (tiles.length <= 1) return undefined;
    if (reply?.ok && reply.tileStates && reply.tileStates.length === tiles.length) {
      return reply.tileStates.map((tone) => (tone === 'refused' ? 'refused' : state === 'caution' ? 'caution' : 'allowed'));
    }
    const mode = this.mode;
    if (mode === 'rectangle' || mode === 'perimeter' || mode === 'line' || this.layStroke) {
      return tiles.map(() => state);
    }
    return undefined;
  }

  /** The feature under the eraser, marked for removal. */
  highlight(): Highlight | undefined {
    if (!this.activeValue || this.tool !== 'erase') return undefined;
    const target = this.confirmValue?.feature ?? this.hovered;
    if (!target || isSpring(this.deps.world.kind(target.kind))) return undefined;
    return { key: `erase|${target.id}|${target.x},${target.y}`, tiles: footprintTiles(target, target.w ?? 1, target.h ?? 1) };
  }

  /** The feature the select tool would pick up under the cursor, for the pointer shape. */
  get hoveredFeature(): WorldFeature | undefined {
    return this.hovered;
  }

  private ghostFeatures(entry: PlaceableInfo, request: EditorPlacement, tiles: readonly TilePoint[], kinds?: readonly (string | null)[]): WorldFeature[] {
    const mode = this.mode ?? 'single';
    // Runs and rings are made of one-tile pieces; a bigger thing (a rowboat on water) is one feature over its tiles.
    if (mode !== 'single' && entry.footprint.w === 1 && entry.footprint.h === 1 && kinds && kinds.length === tiles.length) {
      return tiles.flatMap((t, i) => {
        const kind = kinds[i];
        return kind ? [{ id: `ghost:${i}`, kind, x: t.x, y: t.y }] : [];
      });
    }
    if (entry.feature === null) return [];
    if (mode === 'single' && request.at) {
      return [{ id: 'ghost:0', kind: entry.feature, x: request.at.x, y: request.at.y, ...(entry.natural ? { variant: this.naturalVariant } : {}), ...(entry.footprint.w > 1 ? { w: entry.footprint.w } : {}), ...(entry.footprint.h > 1 ? { h: entry.footprint.h } : {}) }];
    }
    return tiles.map((t, i) => ({ id: `ghost:${i}`, kind: entry.feature as string, x: t.x, y: t.y }));
  }

  /** Tiles to show before the simulation has answered, or when it refuses: the footprint, run ends or area. */
  private fallbackTiles(entry: PlaceableInfo, request: EditorPlacement): TilePoint[] {
    if (request.along && request.along.length > 0) return [...request.along];
    if (request.around) {
      const a = request.around;
      return ringOf(a.x0 - 1, a.y0 - 1, a.x1 + 1, a.y1 + 1);
    }
    if (request.from && request.to) {
      const same = request.from.x === request.to.x && request.from.y === request.to.y;
      return same ? [request.from] : [request.from, request.to];
    }
    if (request.at && request.size) return rectTiles({ at: request.at, size: request.size, clamped: false });
    if (request.at) return this.mode === 'water' ? [request.at] : footprintTiles(request.at, entry.footprint.w, entry.footprint.h);
    return [];
  }

  // ---- Words ---------------------------------------------------------------------------------

  private status(): EditorStatus {
    const normal = (text: string): EditorStatus => ({ text, tone: 'normal' });
    const touch = this.deps.touch?.() === true;
    const click = touch ? 'Tap' : 'Click';
    if (!this.activeValue) return normal('');
    const grab = this.grabValue;
    if (grab) {
      const label = this.labelOf(grab.feature);
      if (grab.phase === 'returning') return grab.reason ? { text: grab.reason, tone: 'refusal' } : normal('Put back.');
      if (grab.allowed === false) return { text: grab.reason ?? `The ${label} does not fit there.`, tone: 'refusal' };
      return normal(`Release to put the ${label} here.${touch ? '' : ' Esc puts it back.'}`);
    }
    const confirm = this.confirmValue;
    if (confirm) return normal(`Remove the ${confirm.label}? Choose Remove or Keep${touch ? '' : ', or press Esc'}.`);
    const siteNeeds = this.hovered?.site ? this.deps.world.siteStatus(this.hovered.id) : null;
    if (this.hovered && siteNeeds !== null && this.tool !== 'place') return normal(`${capitalise(this.labelOf(this.hovered))} ${siteNeeds}.`);
    if (this.tool === 'erase') {
      const kind = this.hovered ? this.deps.world.kind(this.hovered.kind) : undefined;
      if (this.hovered && isSpring(kind)) return { text: 'A spring feeds the streams; it cannot be removed from here.', tone: 'refusal' };
      return normal(this.hovered ? `${click} to remove the ${this.labelOf(this.hovered)}.` : `${click} a tree, rock, building or anything else to remove it.`);
    }
    if (this.tool === 'place' && this.entry) return this.placingStatus(this.entry);
    if (this.hovered && this.canGrab(this.hovered)) return normal(`Drag to move the ${this.labelOf(this.hovered)}. Empty ground still pans the map.`);
    return normal('Drag a tree, rock or building to move it. Drag empty ground to pan the map.');
  }

  private placingStatus(entry: PlaceableInfo): EditorStatus {
    const mode = this.mode ?? 'single';
    const cursor = this.cursor;
    const touch = this.deps.touch?.() === true;
    const click = touch ? 'Tap' : 'Click';
    const putAway = touch ? 'Choose Select to put it away.' : 'Right-click or Esc puts it away.';
    if (isGroundEntry(entry)) {
      const reply = cursor && this.groundPreview?.key === groundKey(entry.ground, cursor) ? this.groundPreview.reply : undefined;
      if (reply && !reply.ok) return { text: reply.reason, tone: 'refusal' };
      return { text: `${entry.title}. ${click} a tile, or press and drag, to paint it. Painting is always at once. ${putAway}`, tone: 'normal' };
    }
    if (cursor) {
      const key = placementKey(this.currentRequest(cursor));
      const reply = this.preview?.key === key ? this.preview.reply : undefined;
      if (reply && !reply.ok) return { text: reply.reason, tone: 'refusal' };
      // A dam's summary is the lake report. Other placeables keep the usual materials sentence.
      if (reply?.ok && (entry.id === 'dam' || entry.id === 'great_dam')) {
        const cost = Object.keys(reply.cost).length > 0 ? ` Cost: ${formatCost(reply.cost)}.` : '';
        return { text: reply.summary + cost, tone: 'normal', advice: reply.advice };
      }
      if (reply?.ok) return { text: describePreview(entry, reply, this.deps.world.gameMode, this.deps.world.resources), tone: 'normal', advice: reply.advice };
    }
    const how: Record<PlacementMode, string> = {
      single: `${click} to place it.`,
      water: `${click} the water to place it.`,
      line: laysByStroke(entry, mode) ? `${click} or drag to lay it.` : 'Press, drag and release to draw it.',
      rectangle: `Press and drag out the area, or ${click.toLowerCase()} for the usual size.`,
      perimeter: 'Press and drag out the area to ring it.',
    };
    return { text: `${entry.title}. ${how[mode]} ${putAway}`, tone: 'normal' };
  }

  private labelOf(feature: WorldFeature): string {
    if (feature.site) return feature.site.feature ? `${this.deps.world.kind(feature.site.feature)?.label ?? 'building'} site` : 'construction site';
    return this.deps.world.kind(feature.kind)?.label ?? feature.kind;
  }

  private setCatalogue(catalogue: PlaceableCatalogue): void {
    // The grounds that may be painted join the things to place, as the palette's Ground group.
    this.catalogueValue = [...catalogue.placeables, ...groundEntries(catalogue.grounds)];
    this.deps.world.learnKinds(
      catalogue.placeables.flatMap((p) => (p.feature ? [{ id: p.feature, label: p.title.toLowerCase(), tags: p.custom ? ['custom'] : [], blocksMovement: p.blocksMovement }] : [])),
    );
    if (this.entry && !this.catalogueValue.some((p) => p.id === this.entry?.id)) this.reset();
    else if (this.entry) this.entry = this.catalogueValue.find((p) => p.id === this.entry?.id);
    this.emit();
  }

  /** Back to nothing chosen and nothing under way (the base tool stays). */
  private reset(): void {
    this.entry = undefined;
    this.shape = undefined;
    this.drawing = undefined;
    this.layStroke = undefined;
    this.paintStroke = undefined;
    this.confirmValue = undefined;
    if (this.grabValue && this.grabValue.phase === 'held') this.grabValue = { ...this.grabValue, target: { x: this.grabValue.feature.x, y: this.grabValue.feature.y }, phase: 'returning' };
    this.preview = undefined;
    this.lastPlacementState = 'allowed';
    this.previews.reset();
    this.groundPreview = undefined;
    this.lastGroundState = 'allowed';
    this.groundPreviews.reset();
  }

  private emit(): void {
    this.listeners.forEach((listener) => listener());
  }
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The tiles of the ring with these corners, each once. */
function ringOf(x0: number, y0: number, x1: number, y1: number): TilePoint[] {
  const out: TilePoint[] = [];
  for (let x = x0; x <= x1; x++) out.push({ x, y: y0 });
  for (let y = y0 + 1; y <= y1; y++) out.push({ x: x1, y });
  for (let x = x1 - 1; x >= x0; x--) out.push({ x, y: y1 });
  for (let y = y1 - 1; y > y0; y--) out.push({ x: x0, y });
  return out;
}
