import { benchSeat, seatOffset, slideSeat, type SeatSlide } from '../game/bench-seat.js';
import { cargoLayout } from '../game/cargo-layout.js';
import type { AppBridge, TilePoint, VillagerActivity, VillagerChangeReply, VillagerId, VillagerView, WorldIntentRequest } from '@agentverse/protocol';
import type { AnimalArt } from '../art/animal-art.js';
import { animalPose } from '../art/animals.js';
import type { LookComposer, LookSheet } from '../art/look-composer.js';
import type { GameAnimation } from '../art/manifest.js';
import { anchorAttention, freshAttention, updateAttention, type AttentionState } from '../game/attention.js';
import { CARRY_HANG, CARRY_LIFT, canDropAnimalOn, canDropOn, dropTargetAt, edgeScroll, freeTileBeside } from '../game/carry.js';
import type { EditorController, Grab } from '../editor/editor-controller.js';
import { SteppedGlide } from '../editor/stepped.js';
import { Camera, steppedLevel } from '../game/camera.js';
import type { WeatherAmbience } from '../scene/weather-layer.js';
import type { DirectorState } from '../game/director-state.js';
import type { LibraryState } from '../game/library-state.js';
import { choosePose, directionOf, PoseSwitcher, type ActionClips, type AgentPose, type PoseChoice } from '../game/villager-animator.js';
import type { VillageState } from '../game/village-state.js';
import { animalWorldActions, groundWorldActions, LEISURE_ACTIONS, villagerMenuEntries } from '../game/world-actions.js';
import { feetPixel, isOldVillager, tileAt, villagerBounds, TILE_PX, VILLAGER_BODY, type Vec2 } from '../game/world-geometry.js';
import type { AnimalTrack } from '../game/world-state.js';
import type { WorldFeature } from '@agentverse/protocol';
import type { WorldState } from '../game/world-state.js';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import type { EditorPress } from '../input/pointer-gesture.js';
import type { PointerButton, PointerSource, ScreenPoint } from '../input/pointer-source.js';
import type { HitTester } from '../input/standalone-bindings.js';
import type { VillageScene } from '../scene/village-scene.js';
import type { ChatPanel } from '../ui/chat-panel.js';
import type { ContextMenu, MenuItem } from '../ui/context-menu.js';
import type { ConversationBubble } from '../ui/conversation-bubble.js';
import { latestResult } from '../ui/conversation-model.js';
import type { DirectorPanel } from '../ui/director-panel.js';
import { PERFORMANCE_LEVELS, type PerformanceLevel } from '../game/performance.js';
import { HAMMER_STRIKE_COLUMN, strikeFrameOf } from '../audio/events.js';
import type { VillageSound } from '../audio/engine.js';
import type { EditorButton } from '../ui/editor-button.js';
import type { EditorPanel } from '../ui/editor-panel.js';
import { GhostCard, ghostCardContent } from '../ui/ghost-card.js';
import type { GhostHit } from '../scene/ghosts.js';
import type { InlineConfirm } from '../ui/inline-confirm.js';
import type { LibraryPanel } from '../ui/library-panel.js';
import type { SettingsPanel } from '../ui/settings-panel.js';
import type { ShareBubble } from '../ui/share-bubble.js';
import { shareChoices } from '../ui/share-choices.js';
import { runShareContext, sharePairs } from './share-context.js';
import { SearchBar } from '../ui/search-bar.js';
import type { SearchResult } from '../ui/search-model.js';
import { SpeechBubble } from '../ui/speech-bubble.js';
import type { Toasts } from '../ui/toast.js';
import type { WakePopup } from '../ui/wake-popup.js';

/** A hover bubble stays this long after the pointer leaves both villager and bubble. */
const INSPECT_LINGER_MS = 1500;
/** Pointer input keeps the loop at full rate for this long. */
const ACTIVE_AFTER_INPUT_MS = 1500;
/** Space between the sprite and a bubble above its head or below its feet, in screen pixels. */
const HEAD_ROOM = 6;
/** The shadow under a villager's feet reaches this far below them, in world pixels. */
const SHADOW_DEPTH = 4;
/** How far inside the uncovered area the focused villager is kept, in screen pixels. */
const FOCUS_MARGIN = 48;
/** A villager on a bench sits this much lower than one standing on the same tile, in world pixels. */

/** The camera starts at this zoom: 32-pixel tiles at twice their size read well on most screens. */
const START_ZOOM = 2;

/** A villager in the user's hand, or just let go and waiting for the core to say where it landed. */
interface Carry {
  readonly villagerId: VillagerId;
  /** The pointer, in screen pixels. */
  screen: ScreenPoint;
  phase: 'held' | 'dropping';
  /** Where it is being put down; null when the carry was cancelled. */
  dropTile: TilePoint | null;
}

/** An animal in the user's hand, handled as a villager's carry is. */
interface AnimalCarry {
  readonly animalId: string;
  screen: ScreenPoint;
  phase: 'held' | 'dropping';
  dropTile: TilePoint | null;
}

/** Per-animal view objects. */
interface AnimalSlot {
  /** Where its ground point is this frame, in world pixels. */
  feet: { x: number; y: number };
  /** Offsets its idle and walk timing from the others'. */
  readonly phaseMs: number;
  placed: boolean;
}

/** The mid-air picture of the hop, used while carried. */
const CARRIED_FRAME = 2;

interface Inspection {
  readonly kind: 'approval' | 'result';
  /** The result text is captured when opened, so it survives the villager going idle. */
  readonly resultText: string;
  awayMs: number;
}

/** Per-villager view objects. */
interface VillagerSlot {
  seatSlide?: SeatSlide | undefined;
  readonly id: VillagerId;
  readonly bubble: SpeechBubble;
  readonly seed: number;
  /** Feet in world pixels this frame; written in place so the frame allocates nothing. */
  feet: { x: number; y: number };
  /** False until the villager has a place in the world. */
  placed: boolean;
  preset: string | undefined;
  sheet: LookSheet | undefined;
  inspection: Inspection | undefined;
  attention: AttentionState | undefined;
  /** Holds a change of animation until the frame on screen has finished. */
  readonly poses: PoseSwitcher;
}

export interface VillageAppDeps {
  readonly bridge: AppBridge;
  readonly state: VillageState;
  readonly world: WorldState;
  readonly director: DirectorState;
  readonly scene: VillageScene;
  readonly looks: LookComposer;
  readonly animalArt: AnimalArt;
  readonly animations: Readonly<Record<string, GameAnimation>>;
  /** Which animation and tool each action uses (the manifest's `characters.actions`). */
  readonly actions?: ActionClips;
  readonly commands: CommandRegistry<VillageCommands>;
  readonly pointer: PointerSource;
  /** Layer for the passive per-villager speech bubbles. */
  readonly bubbleLayer: HTMLElement;
  readonly corner: HTMLElement;
  readonly portrait: (view: VillagerView) => HTMLElement;
  readonly conversation: ConversationBubble;
  readonly menu: ContextMenu;
  readonly wakePopup: WakePopup;
  readonly chat: ChatPanel;
  readonly settings: SettingsPanel;
  readonly directorPanel: DirectorPanel;
  /** The village library and its panel, opened by clicking the library building. */
  readonly library?: LibraryState;
  readonly libraryPanel?: LibraryPanel;
  /** The map editor: its behaviour, its pane, the button that opens it and its small confirm. */
  readonly editor: EditorController;
  readonly editorPanel: EditorPanel;
  readonly editorButton: EditorButton;
  readonly confirm: InlineConfirm;
  /** The "Share context" question that opens when one villager is dropped on another. */
  readonly share: ShareBubble;
  readonly toasts: Toasts;
  /** Wall-clock time, for "last active" ages. */
  readonly now: () => number;
  /** Monotonic local time, for throttles and timers. */
  readonly localNow: () => number;
  readonly performanceLevel: () => PerformanceLevel;
  /** Village sounds, driven once a frame from the pose on screen. */
  readonly sound?: VillageSound;
  /** Whether the user asked the system for less motion: the camera then never glides. */
  readonly reducedMotion: () => boolean;
  /** The tile the view starts on instead of the middle of the village (the preview's `?at=`). */
  readonly startAt?: TilePoint;
}

/**
 * The village view's game logic: keeps a figure per villager in step with app state and the
 * world, defines what every command does, and draws each frame. It reads input only as commands
 * and through PointerSource, so a different host can drive it with different bindings.
 *
 * Villagers are drawn where the world's movement plans put them, animated from the world's
 * actions, with the conversation's state on top: agent work and needing the user outrank
 * village life.
 */
export class VillageApp implements HitTester {
  readonly camera = new Camera(START_ZOOM);
  private readonly slots = new Map<VillagerId, VillagerSlot>();
  /** Villagers whose result was seen and already reported, so it is reported once. */
  private readonly seenReported = new Set<VillagerId>();
  private readonly pose: PoseChoice = { animation: 'idle', tool: null, direction: 's', frame: 0 };
  private readonly fishing: TilePoint[] = [];
  private lastInputAt = Number.NEGATIVE_INFINITY;
  private centred = false;
  private treeFading = false;
  private carry: Carry | undefined;
  private animalCarry: AnimalCarry | undefined;
  /** The two villagers the open "Share context" choice is about. */
  private sharing: { readonly carriedId: VillagerId; readonly targetId: VillagerId } | undefined;
  private readonly animalSlots = new Map<string, AnimalSlot>();
  /** Pixels the camera has been shifted to clear the editor or Town hall. */
  private panelShift = 0;
  private panelShiftUp = 0;
  /** Where on the map a lifted feature was gripped, in world pixels. */
  private grabWorld: Vec2 = { x: 0, y: 0 };
  /** Where the lifted feature is, as a pixel offset from where it stood. */
  private liftOffset: Vec2 = { x: 0, y: 0 };
  private liftGlide: SteppedGlide | undefined;
  private liftGoal = '';
  private lastPointerWorld: Vec2 = { x: 0, y: 0 };
  /** The feature in the hand as last seen, to tell where it was put down. */
  private lastGrab: Grab | undefined;
  /** A feature just put down settling onto its tile: the offset left from the hand's position eases to nothing. */
  private settle: { readonly featureId: string; readonly glide: SteppedGlide } | undefined;
  /** What a hovered subagent ghost is doing. */
  private readonly ghostCard: GhostCard;
  private readonly search: SearchBar;
  private searchDestination: VillagerId | undefined;
  /** Viewport size this frame, so a blow's loudness does not allocate a point. */
  private viewW = 0;
  private viewH = 0;

  constructor(private readonly deps: VillageAppDeps) {
    this.ghostCard = new GhostCard(deps.bubbleLayer);
    this.search = new SearchBar(deps.bubbleLayer, deps.corner, deps.state, deps.portrait,
      (result) => this.pickSearchResult(result), () => deps.chat.clearMatch());
    const { scene } = deps;
    const { manifest, sprites } = scene['art'];
    scene.ghosts.useStrip(sprites.effect('subagent_ghost').map((frame) => scene['atlasTexture'](frame)), manifest.effects.subagent_ghost?.frameMs ?? 220);
    deps.state.subscribe(() => this.syncWithState());
    deps.world.subscribe({ population: () => this.syncWithState(), reset: () => this.syncWithState() });
    deps.world.subscribe({ animals: () => this.syncAnimals(), reset: () => this.syncAnimals() });
    // What the editor asked the core about may no longer hold when the world changes. A site only
    // making progress changes nothing it asked about, so that does not count.
    deps.world.subscribe({
      reset: () => {
        this.centred = false;
        this.carry = undefined;
        this.animalCarry = undefined;
        this.settle = undefined;
        this.sharing = undefined;
        this.lastGrab = undefined;
        deps.editor.cancelDraw();
        deps.editor.cancelGrab();
        deps.scene.setCursor('');
        this.closeTransientUi();
        deps.editor.invalidate();
      },
      tiles: () => deps.editor.invalidate(),
      feature: (_x, _y, before, after) => {
        if (!before || !after || before.id !== after.id || before.kind !== after.kind || before.x !== after.x || before.y !== after.y) deps.editor.invalidate();
      },
      game: () => deps.editor.gameChanged(),
    });
    deps.editorPanel.onClose(() => {
      deps.editor.setActive(false);
      deps.editorButton.setOpen(false);
      this.closeEditorUi();
    });
    deps.pointer.subscribe({
      move: () => (this.lastInputAt = deps.localNow()),
      down: () => {
        this.lastInputAt = deps.localNow();
        // A press on the map catches a map that is still coasting.
        this.searchDestination = undefined;
        this.camera.cancelCentreGlide();
        this.camera.halt();
      },
    });
    this.registerCommands();
    this.syncWithState();
    this.syncAnimals();
  }

  /** Advances and draws one frame. Called by the render loop. */
  frame(deltaMs: number): void {
    const { scene, pointer, conversation, world } = this.deps;
    const viewport = scene.viewportSize;
    this.viewW = viewport.width;
    this.viewH = viewport.height;
    const map = scene.worldPixels;
    this.camera.keepInView({ minX: 0, minY: 0, maxX: map.width, maxY: map.height }, viewport.width, viewport.height);
    this.camera.advance(this.deps.localNow());
    // The part of the window not hidden by an open side panel: the villager being talked to and
    // its bubble are kept inside it.
    const open = { width: Math.max(0, viewport.width - this.coveredRight(viewport.width)), height: Math.max(0, viewport.height - this.coveredBottom(viewport)) };
    this.keepCentreClear(viewport);
    const pointerScreen = pointer.position();
    const cursor = pointerScreen ? this.camera.screenToWorld(pointerScreen) : undefined;
    const cursorTile = cursor && world.inBounds(Math.floor(cursor.x / TILE_PX), Math.floor(cursor.y / TILE_PX)) ? tileAt(cursor) : undefined;
    const simNow = world.simNow();
    const localNow = this.deps.localNow();
    const wallNow = new Date(this.deps.now());
    this.fishing.length = 0;
    const held = this.carry?.phase === 'held' ? this.carry : this.animalCarry?.phase === 'held' ? this.animalCarry : undefined;
    if (held) {
      // Held near a window edge, the view scrolls so the villager can go anywhere on the map.
      const scroll = edgeScroll(held.screen, viewport, deltaMs);
      if (scroll.dx !== 0 || scroll.dy !== 0) this.camera.panBy(-scroll.dx, -scroll.dy);
    }
    for (const slot of this.slots.values()) {
      if (this.carry?.villagerId === slot.id) {
        this.drawCarried(slot, this.carry, localNow);
      } else {
        this.drawVillager(slot, simNow, localNow, wallNow, cursorTile, cursor);
      }
    }
    for (const track of world.animals()) {
      if (this.animalCarry?.animalId === track.id) this.drawCarriedAnimal(track, this.animalCarry);
      else this.drawAnimal(track, simNow);
    }
    this.frameEditor(deltaMs, localNow, pointerScreen, cursorTile, viewport, open);
    if (!this.carry && !this.animalCarry) {
      scene.showDropMarker(undefined);
      scene.showTargetRing(undefined);
      scene.setCursor(this.pointerCursor(pointerScreen));
    }
    this.placeShareChoice();
    scene.drawEffects(localNow, this.fishing);
    this.updateCamera(viewport, open, map.width);
    for (const slot of this.slots.values()) {
      this.updateBubble(slot, deltaMs, pointerScreen);
    }
    const talking = conversation.openFor;
    const talkingSlot = talking ? this.slots.get(talking) : undefined;
    if (talkingSlot?.placed) {
      conversation.place(this.headAnchor(talkingSlot.feet), this.feetAnchor(talkingSlot.feet), open);
    }
    this.camera.prepareRender();
    scene.applyCamera(this.camera);
    const ambience = { ...PERFORMANCE_LEVELS[this.deps.performanceLevel()], reducedMotion: this.deps.reducedMotion() };
    this.treeFading = scene.animateProps(simNow, viewport, deltaMs, world.weather, ambience);
    scene.drawGhosts(localNow, viewport, deltaMs, ambience.reducedMotion);
    this.updateGhostCard(pointerScreen);
    const weatherAmbience: WeatherAmbience = {
      ...ambience,
      fogWorld: { width: map.width, height: map.height, offsetY: this.camera.originY },
    };
    scene.drawSky(deltaMs, world.weather, world.dayPhase, weatherAmbience);
    const { search } = this;
    this.deps.sound?.tick(deltaMs, world.weather, world.dayPhase);
    scene.searchMarkers.draw(search.matches, search.hovered, search.selected, this.camera.zoom, localNow, ambience.reducedMotion, (id) => {
      const anchors = scene.searchAnchors(id);
      if (!anchors) return undefined;
      const bubble = talking === id ? conversation.element : this.slots.get(id)?.bubble.element;
      return {
        head: this.camera.worldToScreen(anchors.head),
        feet: this.camera.worldToScreen(anchors.feet),
        overlayTop: bubble && !bubble.hidden && !bubble.classList.contains('below') ? bubble.getBoundingClientRect().top : undefined,
      };
    });
    scene.render();
  }

  /** True when the loop should use its active rate. */
  isActive(): boolean {
    if (this.carry || this.animalCarry || this.deps.localNow() - this.lastInputAt < ACTIVE_AFTER_INPUT_MS) {
      return true;
    }
    if (this.deps.editor.grab || this.settle || this.deps.editor.isDrawing || this.deps.scene.editor.isAnimating) {
      return true;
    }
    if (this.camera.animating || this.treeFading || this.deps.scene.ghosts.isAnimating) {
      return true;
    }
    // Anyone walking needs smooth steps, whatever the agent behind it is doing.
    const simNow = this.deps.world.simNow();
    for (const track of this.deps.world.villagers()) {
      if (track.motion.isWalking(simNow) || track.motion.settling) return true;
    }
    for (const track of this.deps.world.animals()) {
      if (track.motion.isWalking(simNow) || track.motion.settling) return true;
    }
    return this.deps.state.current.villagers.some((v) => v.activity !== 'idle' && v.activity !== 'dormant');
  }

  villagerAt(point: ScreenPoint): VillagerId | undefined {
    let best: { id: VillagerId; y: number } | undefined;
    for (const slot of this.slots.values()) {
      if (!slot.placed) continue;
      const bounds = villagerBounds(slot.feet);
      const topLeft = this.camera.worldToScreen({ x: bounds.minX, y: bounds.minY });
      const bottomRight = this.camera.worldToScreen({ x: bounds.maxX, y: bounds.maxY });
      // A little slack makes a small sprite easier to hit when zoomed out.
      const slack = 3;
      const inside = point.x >= topLeft.x - slack && point.x <= bottomRight.x + slack && point.y >= topLeft.y - slack && point.y <= bottomRight.y + slack;
      // Of overlapping villagers, the one drawn in front wins.
      if (inside && (!best || slot.feet.y > best.y)) {
        best = { id: slot.id, y: slot.feet.y };
      }
    }
    return best?.id;
  }

  /** The villager whose subagent ghost is under a screen point: clicking a ghost does what clicking its villager does. */
  ghostOwnerAt(point: ScreenPoint): VillagerId | undefined {
    return this.ghostAt(point)?.villagerId;
  }

  private ghostAt(point: ScreenPoint): GhostHit | undefined {
    return this.deps.scene.ghosts.ghostAt(this.camera.screenToWorld(point));
  }

  /** Shows the card for the ghost under the pointer, unless a villager is in front of it or something is carried. */
  private updateGhostCard(pointer: ScreenPoint | undefined): void {
    const hit = pointer && !this.carry && !this.animalCarry && !this.villagerAt(pointer) ? this.ghostAt(pointer) : undefined;
    const subagent = hit && this.deps.state.villager(hit.villagerId)?.subagents?.find((s) => s.id === hit.subagentId);
    if (!hit || !subagent) {
      this.ghostCard.hide();
      return;
    }
    this.ghostCard.show(ghostCardContent(subagent, this.deps.now()), this.camera.worldToScreen({ x: hit.head.x, y: hit.head.y - HEAD_ROOM / this.camera.zoom }));
  }

  /** Tells the scene where a villager's ghosts should follow; costs nothing for one without subagents or ghosts. */
  private followGhosts(slot: VillagerSlot, view: VillagerView | undefined, feet: Vec2, lift: number, onTop: boolean): void {
    const ghosts = this.deps.scene.ghosts;
    const subagents = view?.subagents;
    if (!subagents && !ghosts.isFollowing(slot.id)) return;
    ghosts.follow(slot.id, subagents?.map((s) => s.id) ?? [], { feet, lift, onTop });
  }

  /** The animal drawn under a screen point (the one in front, if several), for picking up, erasing and menus. */
  animalAt(point: ScreenPoint): string | undefined {
    const { animalArt } = this.deps;
    let best: { id: string; y: number } | undefined;
    for (const track of this.deps.world.animals()) {
      const slot = this.animalSlots.get(track.id);
      const def = animalArt.definition(track.species);
      if (!slot?.placed || !def || this.animalCarry?.animalId === track.id) continue;
      const topLeft = this.camera.worldToScreen({ x: slot.feet.x - def.anchor[0], y: slot.feet.y - def.anchor[1] });
      const bottomRight = this.camera.worldToScreen({ x: slot.feet.x - def.anchor[0] + def.frameSize[0], y: slot.feet.y - def.anchor[1] + def.frameSize[1] });
      const slack = 3;
      if (point.x >= topLeft.x - slack && point.x <= bottomRight.x + slack && point.y >= topLeft.y - slack && point.y <= bottomRight.y + slack && (!best || slot.feet.y > best.y)) best = { id: track.id, y: slot.feet.y };
    }
    return best?.id;
  }

  /** What a press here starts while the map editor is open: drawing a run, or lifting a feature (never over a villager). */
  editorPress(point: ScreenPoint): EditorPress | undefined {
    const { editor } = this.deps;
    if (!editor.active) return undefined;
    if (editor.drawsByDragging) return 'draw';
    if (editor.tool !== 'select' || this.villagerAt(point) || this.animalAt(point)) return undefined;
    const feature = this.featureUnder(point);
    return feature && editor.canGrab(feature) ? 'grab' : undefined;
  }

  /** Whether a click here is the editor's: placing, erasing, or putting the chosen thing away. */
  editorClick(point: ScreenPoint, button: PointerButton): boolean {
    const { editor } = this.deps;
    if (!editor.active) return false;
    if (button === 'secondary') return editor.chosen !== undefined || editor.pendingErase !== undefined;
    if (button !== 'primary') return false;
    if (editor.tool === 'place') return !editor.drawsByDragging;
    return editor.tool === 'erase' && !this.villagerAt(point) && (this.animalAt(point) !== undefined || this.featureUnder(point) !== undefined);
  }

  /** Whether the library building is drawn under a screen point, so a click there opens the library. */
  libraryAt(point: ScreenPoint): boolean {
    return this.deps.libraryPanel !== undefined && this.featureUnder(point)?.kind === 'library';
  }

  /** The feature drawn under a screen point: its pixels first (a tree's canopy), then the tiles of its footprint. */
  private featureUnder(point: ScreenPoint): WorldFeature | undefined {
    const { scene, world } = this.deps;
    const at = this.camera.screenToWorld(point);
    const tile = tileAt(at);
    return scene.featureAt(at) ?? (world.inBounds(tile.x, tile.y) ? world.featureAt(tile.x, tile.y) : undefined);
  }

  /** The tile under a screen point, kept on the map (a run dragged past the edge ends at the edge). */
  private clampedTile(point: ScreenPoint): TilePoint {
    const { world } = this.deps;
    const tile = tileAt(this.camera.screenToWorld(point));
    return { x: Math.max(0, Math.min(world.width - 1, tile.x)), y: Math.max(0, Math.min(world.height - 1, tile.y)) };
  }

  /**
   * As the editor or Town hall slides, shift toward the centre of the uncovered map.
   */
  private keepCentreClear(viewport: { readonly width: number; readonly height: number }): void {
    const { editorPanel, directorPanel, libraryPanel } = this.deps;
    const right = Math.max(editorPanel.coveredWidth(viewport.width), directorPanel.coveredWidth(viewport.width), libraryPanel?.coveredWidth(viewport.width) ?? 0);
    const bottom = Math.max(editorPanel.coveredHeight(viewport), directorPanel.coveredHeight(viewport), libraryPanel?.coveredHeight(viewport) ?? 0);
    const shift = -Math.round(right / 2);
    const shiftUp = -Math.round(bottom / 2);
    if (shift === this.panelShift && shiftUp === this.panelShiftUp) return;
    // The pane is sliding: keep drawing at full rate until it has settled.
    this.lastInputAt = this.deps.localNow();
    if (this.centred) this.camera.panBy(shift - this.panelShift, shiftUp - this.panelShiftUp);
    this.panelShift = shift;
    this.panelShiftUp = shiftUp;
  }

  private pointerCursor(pointer: ScreenPoint | undefined): '' | 'grab' | 'grabbing' | 'crosshair' | 'pointer' {
    const { editor } = this.deps;
    const villager = pointer && (this.villagerAt(pointer) || this.animalAt(pointer)) ? 'grab' : pointer && this.ghostAt(pointer) ? 'pointer' : '';
    if (!editor.active || !pointer) return villager;
    if (editor.grab) return 'grabbing';
    if (editor.tool === 'place') return 'crosshair';
    if (villager) return villager;
    if (editor.tool === 'erase') return editor.hoveredFeature ? 'pointer' : '';
    return editor.hoveredFeature && editor.canGrab(editor.hoveredFeature) ? 'grab' : '';
  }

  /**
   * One frame of the map editor: tells it what is under the pointer, scrolls the map when a
   * feature or run is dragged to the edge, shows the lifted feature following the pointer, and
   * hands the ghost and highlight to the scene.
   */
  private frameEditor(deltaMs: number, localNow: number, pointer: ScreenPoint | undefined, cursorTile: TilePoint | undefined, viewport: { width: number; height: number }, open: { width: number; height: number }): void {
    const { editor, scene } = this.deps;
    const instant = this.deps.reducedMotion();
    const zoom = this.camera.zoom;
    if (!editor.active) {
      scene.editor.setGhost(undefined, localNow, instant, zoom);
      scene.editor.setHighlight(undefined, localNow, zoom);
      this.endLift();
      return;
    }
    const feature = pointer && cursorTile ? this.featureUnder(pointer) : undefined;
    editor.hover(cursorTile, feature);
    if (pointer && (editor.grab?.phase === 'held' || editor.isDrawing)) {
      // Near the edge of the open map the view scrolls, so a run or a feature can go anywhere.
      const scroll = edgeScroll(pointer, { width: open.width > 0 ? open.width : viewport.width, height: open.height > 0 ? open.height : viewport.height }, deltaMs);
      if (scroll.dx !== 0 || scroll.dy !== 0) this.camera.panBy(-scroll.dx, -scroll.dy);
      if (editor.grab?.phase === 'held') editor.grabMove(this.clampedTile(pointer));
    }
    if (pointer) this.lastPointerWorld = this.camera.screenToWorld(pointer);
    this.frameLift(localNow, instant);
    scene.editor.setGhost(editor.ghost(), localNow, instant, zoom);
    scene.editor.setHighlight(editor.highlight(), localNow, zoom);
    scene.editor.update(localNow, instant, zoom);
  }

  /** A carried feature rides the pointer with its shadow on the ground; on release it settles on the tile or goes back. */
  private frameLift(localNow: number, instant: boolean): void {
    const { editor, scene, world } = this.deps;
    const grab = editor.grab;
    if (grab && world.featureAt(grab.feature.x, grab.feature.y)?.id === grab.feature.id) {
      this.lastGrab = grab;
      this.settle = undefined;
    } else {
      // The core has moved it (or it is gone): it is drawn afresh where it now stands, and settles from where the hand left it.
      const was = this.lastGrab;
      this.lastGrab = undefined;
      const now = was ? world.featureById(was.feature.id) : undefined;
      if (was && now && (now.x !== was.feature.x || now.y !== was.feature.y) && !this.settle) {
        const glide = new SteppedGlide({ x: this.liftOffset.x - (now.x - was.feature.x) * TILE_PX, y: this.liftOffset.y - (now.y - was.feature.y) * TILE_PX });
        glide.moveTo({ x: 0, y: 0 }, localNow, instant);
        this.settle = { featureId: now.id, glide };
      }
      this.frameSettle(localNow);
      return;
    }
    let height = CARRY_LIFT;
    if (grab.phase === 'held') {
      this.liftOffset = { x: this.lastPointerWorld.x - this.grabWorld.x, y: this.lastPointerWorld.y - this.grabWorld.y };
      this.liftGlide = undefined;
      this.liftGoal = '';
    } else {
      const goal = { x: (grab.target.x - grab.feature.x) * TILE_PX, y: (grab.target.y - grab.feature.y) * TILE_PX };
      const key = `${grab.phase}|${goal.x},${goal.y}`;
      if (!this.liftGlide || this.liftGoal !== key) {
        this.liftGlide = new SteppedGlide(this.liftOffset);
        this.liftGlide.moveTo(goal, localNow, instant);
        this.liftGoal = key;
      }
      this.liftOffset = this.liftGlide.at(localNow);
      if (!this.liftGlide.isMoving(localNow)) {
        height = 0;
        if (grab.phase === 'returning') editor.finishGrab();
      }
    }
    const dx = Math.round(this.liftOffset.x);
    const dy = Math.round(this.liftOffset.y);
    scene.liftFeature({ featureId: grab.feature.id, originX: grab.feature.x, originY: grab.feature.y, dx, dy, height });
    const w = (grab.feature.w ?? 1) * TILE_PX;
    const h = (grab.feature.h ?? 1) * TILE_PX;
    scene.editor.setLiftShadow({ x: grab.feature.x * TILE_PX + dx + 2, y: (grab.feature.y + (grab.feature.h ?? 1)) * TILE_PX + dy - 8, w: w - 4, h: Math.min(8, h / 2) });
  }

  /** Eases a put-down feature from where the hand left it onto its tile, setting it down as it arrives. */
  private frameSettle(localNow: number): void {
    const settle = this.settle;
    const feature = settle ? this.deps.world.featureById(settle.featureId) : undefined;
    if (!settle || !feature || !settle.glide.isMoving(localNow)) {
      this.settle = undefined;
      this.endLift();
      return;
    }
    const at = settle.glide.at(localNow);
    const dx = Math.round(at.x);
    const dy = Math.round(at.y);
    this.deps.scene.liftFeature({ featureId: feature.id, originX: feature.x, originY: feature.y, dx, dy, height: CARRY_LIFT });
    this.deps.scene.editor.setLiftShadow({ x: feature.x * TILE_PX + dx + 2, y: (feature.y + (feature.h ?? 1)) * TILE_PX + dy - 8, w: (feature.w ?? 1) * TILE_PX - 4, h: Math.min(8, ((feature.h ?? 1) * TILE_PX) / 2) });
  }

  private endLift(): void {
    this.deps.scene.liftFeature(undefined);
    this.deps.scene.editor.setLiftShadow(undefined);
    this.liftGlide = undefined;
    this.liftGoal = '';
  }

  private drawVillager(slot: VillagerSlot, simNow: number, localNow: number, wallNow: Date, cursorTile: TilePoint | undefined, cursor: Vec2 | undefined): void {
    const { world, state, scene } = this.deps;
    const track = world.villager(slot.id);
    const view = state.villager(slot.id);
    if (!track || !view) {
      slot.placed = false;
      scene.drawVillager(slot.id, { feet: slot.feet, frame: undefined, sleeping: false, old: false }, localNow);
      return;
    }
    const sample = track.motion.sample(simNow);
    const feet = feetPixel(sample.x, sample.y);
    slot.feet.x = feet.x;
    slot.feet.y = feet.y;
    slot.placed = true;
    const activity = view.activity;

    let facing = sample.facing;
    if (activity === 'waiting-approval' || activity === 'has-result') {
      slot.attention ??= freshAttention();
      const order = updateAttention(slot.attention, {
        villager: track.motion.restingTile,
        moving: sample.moving,
        cursor: cursorTile,
        mapWidth: world.width,
        mapHeight: world.height,
        now: localNow,
        simNow,
      });
      if (order) {
        // Silently: if the spot cannot be reached it simply waits where it is.
        void this.deps.bridge.submitIntent({ villagerId: slot.id, actionId: 'go_to', target: { type: 'tile', x: order.x, y: order.y } });
      }
      if (!sample.moving && cursor) {
        facing = cursor.x < feet.x ? 'w' : 'e';
      }
    } else {
      slot.attention = undefined;
    }

    const action = track.action;
    const seatFeature = action?.actionId === 'sit_bench' && action.target && !sample.moving
      ? world.featureAt(action.target.x, action.target.y) : undefined;
    const seat = seatFeature && world.kind(seatFeature.kind)?.tags.includes('seat')
      ? benchSeat(seatFeature, feet, action?.seat ?? 0, scene.seatDepth(seatFeature.id)) : undefined;
    slot.seatSlide = slideSeat(slot.seatSlide, seat, localNow);
    if (slot.seatSlide) {
      const offset = seatOffset(slot.seatSlide, localNow);
      slot.feet.x += offset.x;
      slot.feet.y += offset.y;
      if (!seat && offset.x === 0 && offset.y === 0) slot.seatSlide = undefined;
    }
    const sliding = slot.seatSlide !== undefined;
    const agent = sliding || action?.actionId === 'campfire' ? 'none' : this.agentPose(slot.id, activity);
    if (action && action.animation === 'fish' && action.target && !sample.moving) {
      this.fishing.push(action.target);
    }
    // Doing something on the spot, it faces the way the simulation said when the action began.
    if (sliding) facing = 's';
    else if (action && !sample.moving && agent === 'none') facing = action.facing;
    choosePose(
      {
        nowMs: simNow,
        moving: !sliding && sample.moving,
        facing,
        action: sliding && !seat ? { actionId: 'sit_bench', animation: 'sit', startMs: simNow } : action,
        agent,
        hopStartMs: slot.attention?.hopStartMs ?? null,
        seed: slot.seed,
      },
      this.deps.animations,
      this.pose,
      this.deps.actions,
    );
    slot.poses.apply(this.pose, this.deps.animations, simNow, sliding);
    this.hearSwing(slot);
    const sheet = slot.sheet;
    const frame = sheet?.frame(this.pose.animation, this.pose.tool, this.pose.direction, this.pose.frame, this.pose.prop ?? null) ?? sheet?.frame('idle', null, this.pose.direction, 0);
    const dormant = activity === 'dormant';
    const cart = track.cargo?.cart;
    const trail = cart ? track.motion.trail(simNow, cart.at) : undefined;
    const layout = track.cargo && (track.cargo.bag || cart)
      ? cargoLayout(slot.feet, facing, sample.moving, this.pose.frame, trail && feetPixel(trail.x, trail.y)) : undefined;
    scene.drawVillager(slot.id, {
      feet: slot.feet, frame, ...(slot.seatSlide ? { sortKey: slot.seatSlide.depth } : {}), sleeping: dormant, old: dormant && isOldVillager(view.profile.lastActiveAt, wallNow),
      ...(layout && track.cargo?.bag ? { bag: { ...layout.bag, level: track.cargo.bag } } : {}),
      ...(layout && cart ? { cart: { ...layout.cart, frame: cart.frame } } : {}),
    }, localNow);
    this.followGhosts(slot, view, slot.feet, 0, false);
  }

  /** Chop, mine and hammer blows for the pose just chosen. Nothing is allocated on a quiet frame. */
  private hearSwing(slot: VillagerSlot): void {
    const sound = this.deps.sound;
    if (!sound) return;
    const frames = this.deps.animations[this.pose.animation]?.frames;
    const zoom = this.camera.zoom;
    const tool = this.pose.tool;
    sound.hearWork(
      slot.id,
      tool === 'tool.axe' ? 'chop' : tool === 'tool.pickaxe' ? 'mine' : tool === 'tool.hammer' ? 'build' : 'none',
      this.pose.frame,
      frames?.length ?? 0,
      frames ? (tool === 'tool.hammer' ? strikeFrameOf(frames, HAMMER_STRIKE_COLUMN) : strikeFrameOf(frames)) : -1,
      slot.feet.x * zoom + this.camera.originX,
      (slot.feet.y - VILLAGER_BODY.height * 0.5) * zoom + this.camera.originY,
      zoom,
      this.viewW,
      this.viewH,
    );
  }

  /** Keeps a view slot and a scene sprite for every animal in the world. */
  private syncAnimals(): void {
    const ids: string[] = [];
    for (const track of this.deps.world.animals()) {
      ids.push(track.id);
      if (!this.animalSlots.has(track.id)) this.animalSlots.set(track.id, { feet: { x: 0, y: 0 }, phaseMs: (hashId(track.id) % 997) * 3, placed: false });
    }
    for (const id of [...this.animalSlots.keys()]) if (!ids.includes(id)) this.animalSlots.delete(id);
    this.deps.scene.syncAnimals(ids);
  }

  private drawAnimal(track: AnimalTrack, simNow: number): void {
    const { animalArt, scene, world } = this.deps;
    const slot = this.animalSlots.get(track.id);
    const variant = animalArt.variant(track.species, track.id);
    const def = animalArt.definition(track.species);
    if (!slot || !def || variant === undefined) return;
    const sample = track.motion.sample(simNow);
    const feet = feetPixel(sample.x, sample.y);
    slot.feet.x = feet.x;
    slot.feet.y = feet.y;
    slot.placed = true;
    const direction = directionOf(sample.facing);
    const pose = animalPose(def, {
      moving: sample.moving,
      grazing: track.state === 'grazing',
      onWater: world.waterAt(Math.floor(sample.x + 0.5), Math.floor(sample.y + 0.5)) > 0,
      nowMs: simNow,
      stateSinceMs: track.stateSinceMs,
      phaseMs: slot.phaseMs,
    });
    const placement = animalArt.placement(track.species, feet.x, feet.y);
    if (!placement) return;
    scene.drawAnimal(track.id, {
      ...placement,
      picture: animalArt.picture(track.species, variant, pose.animation, direction, pose.idleFrame ? 0 : pose.ms),
      shadow: pose.shadowless ? undefined : animalArt.shadow(track.species, direction),
    });
  }

  /** An animal in the hand: lifted, following the pointer, over an outline of where it would land. */
  private drawCarriedAnimal(track: AnimalTrack, carry: AnimalCarry): void {
    const { animalArt, scene, world } = this.deps;
    const slot = this.animalSlots.get(track.id);
    const variant = animalArt.variant(track.species, track.id);
    if (!slot || variant === undefined) return;
    let feet: Vec2;
    if (carry.phase === 'held') {
      const pointer = this.camera.screenToWorld(carry.screen);
      feet = { x: pointer.x, y: pointer.y + CARRY_HANG };
    } else if (carry.dropTile) {
      feet = feetPixel(carry.dropTile.x, carry.dropTile.y);
    } else {
      const at = track.motion.sample(world.simNow());
      feet = feetPixel(at.x, at.y);
    }
    slot.feet.x = feet.x;
    slot.feet.y = feet.y;
    slot.placed = true;
    const held = carry.phase === 'held';
    const placement = animalArt.placement(track.species, feet.x, feet.y);
    if (!placement) return;
    scene.drawAnimal(track.id, { ...placement, picture: animalArt.picture(track.species, variant, 'idle', 's', 0), shadow: animalArt.shadow(track.species, 's'), lift: held ? CARRY_LIFT : 0, onTop: held });
    if (held) {
      const tile = tileAt(feet);
      scene.showDropMarker({ tile, valid: canDropAnimalOn(world, animalArt.definition(track.species)?.animations['swim'] !== undefined, tile) });
    } else {
      scene.showDropMarker(undefined);
    }
  }

  /** Lets go of the carried animal: on `tile`, or where it was picked up when null. */
  private letGoAnimal(tile: TilePoint | null): void {
    const carry = this.animalCarry;
    if (!carry || carry.phase !== 'held') return;
    carry.phase = 'dropping';
    carry.dropTile = tile;
    this.deps.scene.showDropMarker(undefined);
    this.deps.bridge
      .dropAnimal(carry.animalId, tile)
      .then((reply) => {
        if (reply.outcome !== 'placed' && tile !== null && reply.reason) this.deps.toasts.show(reply.reason, 'refusal');
      })
      .catch((error: unknown) => console.error('Could not put the animal down', error))
      .finally(() => {
        if (this.animalCarry === carry) {
          this.animalCarry = undefined;
          this.deps.scene.setCursor('');
        }
      });
  }

  /** A villager in the hand: lifted, following the pointer, over an outline of where it would land. */
  private drawCarried(slot: VillagerSlot, carry: Carry, localNow: number): void {
    const { scene, world, state } = this.deps;
    let feet: Vec2;
    let held = false;
    if (carry.phase === 'held') {
      const pointer = this.camera.screenToWorld(carry.screen);
      feet = { x: pointer.x, y: pointer.y + CARRY_HANG };
      held = true;
    } else if (carry.dropTile) {
      feet = feetPixel(carry.dropTile.x, carry.dropTile.y);
    } else {
      const track = world.villager(slot.id);
      const at = track ? track.motion.sample(world.simNow()) : { x: 0, y: 0 };
      feet = feetPixel(at.x, at.y);
    }
    slot.feet.x = feet.x;
    slot.feet.y = feet.y;
    slot.placed = true;
    const sheet = slot.sheet;
    const body = held ? (sheet?.splitFrame('body', 'hop', 's', CARRIED_FRAME) ?? sheet?.frame('hop', null, 's', CARRIED_FRAME)) : sheet?.frame('idle', null, 's', 0);
    const shadow = held ? sheet?.splitFrame('shadow', 'idle', 's', 0) : undefined;
    const view = state.villager(slot.id);
    const lift = held ? CARRY_LIFT : 0;
    const level = world.villager(slot.id)?.cargo?.bag;
    const bag = level ? { ...cargoLayout({ x: feet.x, y: feet.y - lift }, 's', false, 0).bag, level } : undefined;
    scene.drawVillager(slot.id, {
      feet, frame: body, shadow, lift, onTop: held, sleeping: view?.activity === 'dormant', old: false,
      ...(bag === undefined ? {} : { bag }),
    }, localNow);
    this.followGhosts(slot, view, feet, held ? CARRY_LIFT : 0, held);
    // Held over another villager, the ring under it replaces the marker on the ground: letting go shares context.
    const target = held ? this.shareTargetAt(carry.screen, slot.id) : undefined;
    scene.showTargetRing(target?.feet);
    if (held && !target) {
      const tile = tileAt(feet);
      scene.showDropMarker({ tile, valid: canDropOn(world, slot.id, tile) });
    } else {
      scene.showDropMarker(undefined);
    }
  }

  /** The villager under the pointer that a carried one would share context with, if any. */
  private shareTargetAt(screen: ScreenPoint, carriedId: VillagerId): VillagerSlot | undefined {
    const id = dropTargetAt(this.camera.screenToWorld(screen), this.slots.values(), carriedId);
    return id === undefined ? undefined : this.slots.get(id);
  }

  /**
   * Lets go of the carried villager: on `tile`, or back where it came from when null. With a
   * `shareWith` villager, the choice of what to share opens once it has been put down.
   */
  private letGo(tile: TilePoint | null, shareWith?: VillagerId): void {
    const carry = this.carry;
    if (!carry || carry.phase !== 'held') return;
    carry.phase = 'dropping';
    carry.dropTile = tile;
    this.deps.scene.showDropMarker(undefined);
    this.deps.scene.showTargetRing(undefined);
    const villagerId = carry.villagerId;
    this.deps.bridge
      .dropVillager(villagerId, tile)
      .then((reply) => {
        if (reply.outcome !== 'placed' && tile !== null && reply.reason) {
          this.deps.toasts.show(reply.reason, 'refusal');
        }
        if (shareWith !== undefined) this.openShareChoice(villagerId, shareWith, reply.at);
        // One that needs the user stays where it was put, rather than walking back to the cursor.
        const activity = this.deps.state.villager(villagerId)?.activity;
        const slot = this.slots.get(villagerId);
        if (slot && (activity === 'waiting-approval' || activity === 'has-result')) {
          slot.attention ??= freshAttention();
          anchorAttention(slot.attention, reply.at);
        }
      })
      .catch((error: unknown) => console.error('Could not put the villager down', error))
      .finally(() => {
        if (this.carry === carry) {
          this.carry = undefined;
          this.deps.scene.setCursor('');
        }
      });
  }

  /** Opens the "Share context" choice between a villager just put down and the one it was dropped on. */
  private openShareChoice(carriedId: VillagerId, targetId: VillagerId, carriedAt: TilePoint): void {
    const { state, commands, share } = this.deps;
    const carried = state.villager(carriedId);
    const target = state.villager(targetId);
    const targetSlot = this.slots.get(targetId);
    if (!carried || !target || !targetSlot) return;
    const party = (view: VillagerView) => ({ name: view.profile.name, hasConversation: view.journal.some((entry) => entry.role === 'user') });
    this.closeTransientUi();
    this.sharing = { carriedId, targetId };
    share.open(
      this.shareAnchor(feetPixel(carriedAt.x, carriedAt.y), targetSlot.feet),
      shareChoices(party(carried), party(target)),
      (direction) => commands.execute('villager.shareContext', { carriedId, targetId, direction }),
    );
  }

  /** Where the choice bubble hangs: above the heads of the two villagers, halfway between them. */
  private shareAnchor(a: Vec2, b: Vec2): ScreenPoint {
    return this.camera.worldToScreen({ x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - VILLAGER_BODY.height - HEAD_ROOM / this.camera.zoom });
  }

  /** Keeps the open choice bubble between its two villagers as they or the view move. */
  private placeShareChoice(): void {
    const sharing = this.sharing;
    if (!sharing) return;
    if (!this.deps.share.isOpen) {
      this.sharing = undefined;
      return;
    }
    const carried = this.slots.get(sharing.carriedId);
    const target = this.slots.get(sharing.targetId);
    if (carried?.placed && target?.placed) this.deps.share.place(this.shareAnchor(carried.feet, target.feet));
  }

  private agentPose(id: VillagerId, activity: VillagerActivity): AgentPose {
    switch (activity) {
      case 'dormant':
        return 'asleep';
      case 'waiting-approval':
      case 'has-result':
        return 'attention';
      case 'working': {
        const speech = this.deps.state.speechOf(id);
        if (speech.streaming.length > 0) return 'talking';
        if (speech.statusKind === 'thinking') return 'thinking';
        if (speech.statusKind === 'tool') return 'tool-work';
        return 'working';
      }
      case 'idle':
        return 'none';
    }
  }

  private pickSearchResult(result: SearchResult): void {
    if (result.chat) {
      this.deps.commands.execute('villager.openChat', { villagerId: result.id });
      this.deps.chat.revealMatch(result.chat.messageId, result.chat.messageRange);
    } else {
      this.closeTransientUi();
      this.closeSidePanels();
    }
    this.lastInputAt = this.deps.localNow();
    this.searchDestination = result.id;
  }

  private updateCamera(viewport: { width: number; height: number }, open: { width: number; height: number }, mapWidth: number): void {
    if (viewport.width <= 0 || viewport.height <= 0) {
      return;
    }
    if (!this.centred && mapWidth > 0) {
      const centre = this.deps.startAt ?? this.deps.world.centre;
      this.camera.centerOn(feetPixel(centre.x, centre.y), viewport.width, viewport.height);
      this.centred = true;
    }
    if (this.searchDestination) {
      const track = this.search.selected === this.searchDestination ? this.deps.world.villager(this.searchDestination) : undefined;
      const sample = track?.motion.sample(this.deps.world.simNow());
      if (sample || this.search.selected !== this.searchDestination) this.searchDestination = undefined;
      if (sample) {
        this.camera.glideToCentre(feetPixel(sample.x, sample.y), open.width || viewport.width, open.height || viewport.height,
          this.deps.localNow(), !this.deps.reducedMotion());
        return;
      }
    }
    if (this.camera.centring) return;
    // Keep the villager the user is talking to on screen and out from under a side panel.
    const focus = this.deps.conversation.openFor ?? this.deps.chat.openFor;
    const focusSlot = focus ? this.slots.get(focus) : undefined;
    const height = Math.min(open.height, viewport.height - this.deps.conversation.coveredHeight(viewport.height));
    if (focusSlot?.placed && open.width > 0 && height > 0) {
      this.camera.panToShow(focusSlot.feet, open.width, height, Math.min(FOCUS_MARGIN, height / 3));
    }
  }

  /** What the open panel hides at the bottom, on a screen so narrow that panels are sheets. */
  private coveredBottom(viewport: { readonly width: number; readonly height: number }): number {
    return Math.max(
      this.deps.chat.coveredHeight(viewport),
      this.deps.settings.coveredHeight(viewport),
      this.deps.directorPanel.coveredHeight(viewport),
      this.deps.editorPanel.coveredHeight(viewport),
      this.deps.libraryPanel?.coveredHeight(viewport) ?? 0,
    );
  }

  private coveredRight(viewportWidth: number): number {
    return Math.max(
      this.deps.chat.coveredWidth(viewportWidth),
      this.deps.settings.coveredWidth(viewportWidth),
      this.deps.directorPanel.coveredWidth(viewportWidth),
      this.deps.editorPanel.coveredWidth(viewportWidth),
      this.deps.libraryPanel?.coveredWidth(viewportWidth) ?? 0,
    );
  }

  private syncWithState(): void {
    const { villagers } = this.deps.state.current;
    for (const view of villagers) {
      const id = view.profile.id;
      let slot = this.slots.get(id);
      if (!slot) {
        slot = {
          id,
          bubble: new SpeechBubble(this.deps.bubbleLayer),
          seed: hashId(id),
          feet: { x: 0, y: 0 },
          placed: false,
          preset: undefined,
          sheet: undefined,
          inspection: undefined,
          attention: undefined,
          poses: new PoseSwitcher(),
        };
        this.slots.set(id, slot);
      }
      this.loadLook(slot, view.profile.look?.preset ?? 'villager');
      this.acknowledgeIfSeen(view);
    }
    const ids = new Set(villagers.map((v) => v.profile.id));
    for (const [id, slot] of this.slots) {
      if (!ids.has(id)) {
        slot.bubble.element.remove();
        this.slots.delete(id);
        // A villager who left the village takes its open conversation with it.
        if (this.deps.conversation.openFor === id) this.deps.conversation.close();
        if (this.deps.chat.openFor === id) this.deps.chat.close();
      }
    }
    this.deps.scene.syncVillagers([...ids]);
  }

  private loadLook(slot: VillagerSlot, preset: string): void {
    if (slot.preset === preset) return;
    slot.preset = preset;
    this.deps.looks
      .sheet(preset)
      .then((sheet) => {
        if (slot.preset === preset) slot.sheet = sheet;
      })
      .catch((error: unknown) => console.error(`Could not compose the look ${preset}`, error));
  }

  /**
   * A result that finishes while its conversation is on screen has been seen: the villager need
   * not walk over and ask for attention.
   */
  private acknowledgeIfSeen(view: VillagerView): void {
    const id = view.profile.id;
    if (view.activity !== 'has-result') {
      this.seenReported.delete(id);
      return;
    }
    const visible = this.deps.conversation.openFor === id || this.deps.chat.openFor === id;
    if (visible && !this.seenReported.has(id)) {
      this.seenReported.add(id);
      void this.deps.bridge.markResultSeen(id);
    }
  }

  private headAnchor(feet: Vec2): ScreenPoint {
    return this.camera.worldToScreen({ x: feet.x, y: feet.y - VILLAGER_BODY.height - HEAD_ROOM / this.camera.zoom });
  }

  private feetAnchor(feet: Vec2): ScreenPoint {
    // Below the shadow, so a bubble placed under the villager never overlaps any of it.
    return this.camera.worldToScreen({ x: feet.x, y: feet.y + SHADOW_DEPTH + HEAD_ROOM / this.camera.zoom });
  }

  private updateBubble(slot: VillagerSlot, deltaMs: number, pointer: ScreenPoint | undefined): void {
    const id = slot.id;
    const view = this.deps.state.villager(id);
    const { bubble } = slot;
    bubble.moveTo(this.headAnchor(slot.feet));

    if (!view || !slot.placed || this.deps.conversation.openFor === id || this.carry?.villagerId === id) {
      // The conversation bubble already shows everything the passive bubble would.
      slot.inspection = undefined;
      bubble.hide();
      return;
    }

    const inspection = slot.inspection;
    if (inspection) {
      if (inspection.kind === 'approval' && (view.activity !== 'waiting-approval' || !view.pendingPermission)) {
        slot.inspection = undefined;
      } else {
        const near = (pointer !== undefined && this.villagerAt(pointer) === id) || bubble.isHovered;
        inspection.awayMs = near ? 0 : inspection.awayMs + deltaMs;
        if (inspection.awayMs > INSPECT_LINGER_MS) {
          slot.inspection = undefined;
        }
      }
    }

    if (slot.inspection?.kind === 'approval' && view.pendingPermission) {
      bubble.show({
        kind: 'approval',
        request: view.pendingPermission,
        allow: () => this.deps.commands.execute('villager.allow', { villagerId: id }),
        deny: () => this.deps.commands.execute('villager.deny', { villagerId: id }),
      });
      return;
    }
    if (slot.inspection?.kind === 'result') {
      bubble.show({
        kind: 'result',
        text: slot.inspection.resultText,
        openChat: () => this.deps.commands.execute('villager.openChat', { villagerId: id }),
      });
      return;
    }
    switch (view.activity) {
      case 'working':
        bubble.show({ kind: 'line', text: this.deps.state.bubbleLine(id) ?? 'Working…', tone: 'normal' });
        return;
      case 'waiting-approval':
        bubble.show({ kind: 'line', text: 'Needs your OK. Hover me.', tone: 'alert' });
        return;
      case 'has-result':
        bubble.show({ kind: 'line', text: 'Done! Hover me.', tone: 'alert' });
        return;
      default:
        bubble.hide();
    }
  }

  private registerCommands(): void {
    const { commands, bridge, state, conversation, chat } = this.deps;
    const view = (id: VillagerId): VillagerView | undefined => state.villager(id);
    const activityOf = (id: VillagerId) => view(id)?.activity;
    const awake = (id: VillagerId): boolean => activityOf(id) !== undefined && activityOf(id) !== 'dormant';
    const acknowledge = (id: VillagerId): void => {
      const current = view(id);
      if (current) this.acknowledgeIfSeen(current);
    };

    commands.register('villager.primary', {
      run: ({ villagerId }) => {
        if (activityOf(villagerId) === 'dormant') {
          commands.execute('villager.showWakePrompt', { villagerId });
        } else if (chat.openFor === villagerId) {
          // Its full chat is already open; a bubble would only repeat it.
          chat.focusPrompt();
        } else {
          // Working and waiting villagers open the bubble too: it shows progress, the request and Stop.
          commands.execute('villager.converse', { villagerId });
        }
      },
    });

    commands.register('villager.inspect', {
      run: ({ villagerId }) => {
        const current = view(villagerId);
        const slot = this.slots.get(villagerId);
        if (!current || !slot || conversation.openFor === villagerId) {
          return;
        }
        if (current.activity === 'waiting-approval' && current.pendingPermission) {
          slot.inspection = { kind: 'approval', resultText: '', awayMs: 0 };
        } else if (current.activity === 'has-result') {
          slot.inspection = { kind: 'result', resultText: latestResult(current), awayMs: 0 };
          // Seeing the bubble counts as seeing the result.
          void bridge.markResultSeen(villagerId);
        }
      },
    });

    commands.register('villager.converse', {
      isEnabled: ({ villagerId }) => awake(villagerId),
      run: ({ villagerId }) => {
        if (conversation.openFor !== villagerId) {
          this.closeTransientUi();
        }
        // A sheet stands where the conversation would, so the one gives way to the other.
        if (this.coveredBottom(this.deps.scene.viewportSize) > 0) this.closeSidePanels();
        conversation.open(villagerId);
        const slot = this.slots.get(villagerId);
        if (slot?.placed) {
          conversation.place(this.headAnchor(slot.feet), this.feetAnchor(slot.feet), this.deps.scene.viewportSize);
        }
        acknowledge(villagerId);
      },
    });

    commands.register('villager.send', {
      run: async ({ villagerId, text }) => {
        if (activityOf(villagerId) === 'has-result') {
          // The reply is being acknowledged by the new prompt; drop any open result bubble.
          const slot = this.slots.get(villagerId);
          if (slot) slot.inspection = undefined;
        }
        await bridge.sendPrompt(villagerId, text);
      },
    });

    commands.register('villager.showWakePrompt', {
      isEnabled: ({ villagerId }) => activityOf(villagerId) === 'dormant',
      run: ({ villagerId }) => {
        const current = view(villagerId);
        if (!current) {
          return;
        }
        this.closeTransientUi();
        this.deps.wakePopup.open(current, isOldVillager(current.profile.lastActiveAt, new Date(this.deps.now())), {
          wake: () => {
            this.deps.wakePopup.close();
            commands.execute('villager.wake', { villagerId });
          },
          openChat: () => commands.execute('villager.openChat', { villagerId }),
          cancel: () => this.deps.wakePopup.close(),
        });
      },
    });

    commands.register('villager.wake', {
      isEnabled: ({ villagerId }) => activityOf(villagerId) === 'dormant',
      run: ({ villagerId }) => bridge.wake(villagerId),
    });

    const decide = (villagerId: VillagerId, allow: boolean): Promise<void> | undefined => {
      const request = view(villagerId)?.pendingPermission;
      const slot = this.slots.get(villagerId);
      if (slot) slot.inspection = undefined;
      if (!request) return undefined;
      return bridge.resolvePermission(villagerId, request.id, allow ? { behavior: 'allow' } : { behavior: 'deny', message: 'The user declined.' });
    };
    const hasPending = ({ villagerId }: { villagerId: VillagerId }): boolean => view(villagerId)?.pendingPermission !== undefined;
    commands.register('villager.allow', { isEnabled: hasPending, run: ({ villagerId }) => decide(villagerId, true) });
    commands.register('villager.deny', { isEnabled: hasPending, run: ({ villagerId }) => decide(villagerId, false) });

    commands.register('villager.interrupt', {
      isEnabled: ({ villagerId }) => activityOf(villagerId) === 'working' || activityOf(villagerId) === 'waiting-approval',
      run: ({ villagerId }) => bridge.interrupt(villagerId),
    });

    commands.register('villager.openChat', {
      run: ({ villagerId }) => {
        // Replaces the bubble (the second click of a double-click lands here after the first opened it).
        this.closeTransientUi();
        this.closeSidePanels();
        chat.open(villagerId);
        acknowledge(villagerId);
      },
    });

    commands.register('villager.openSettings', {
      run: ({ villagerId }) => {
        this.closeTransientUi();
        this.closeSidePanels();
        this.deps.settings.open(villagerId);
      },
    });

    commands.register('villager.update', { run: ({ villagerId, patch }) => bridge.updateVillager(villagerId, patch) });
    commands.register('villager.discardContext', { run: ({ villagerId }) => bridge.discardContext(villagerId) });
    commands.register('villager.shareContext', {
      run: ({ carriedId, targetId, direction }) =>
        runShareContext(
          {
            shareContext: (from, to) => bridge.shareContext(from, to),
            nameOf: (id) => view(id)?.profile.name,
            toast: (text, tone) => this.deps.toasts.show(text, tone),
            // Show the "Has context from" note at once in the listener's conversation.
            showReceived: (listenerId) => {
              this.closeTransientUi();
              this.deps.conversation.open(listenerId);
            },
          },
          sharePairs(direction, carriedId, targetId),
        ),
    });
    commands.register('credentials.save', { run: async ({ provider, key }) => void (await bridge.setApiKey(provider, key)) });
    commands.register('credentials.clear', { run: async ({ provider }) => void (await bridge.clearApiKey(provider)) });
    commands.register('townHall.settings', {
      run: () => {
        this.closeTransientUi();
        this.closeSidePanels();
        this.deps.directorPanel.open('settings');
      },
    });

    // Village life only for a villager with nothing on its mind: agent work takes priority.
    const free = ({ villagerId }: { villagerId: VillagerId }): boolean => activityOf(villagerId) === 'idle';
    commands.register('villager.cancelTask', {
      isEnabled: (args) => free(args) && this.deps.world.villager(args.villagerId)?.task !== null,
      run: async ({ villagerId }) => this.report(await bridge.cancelTask(villagerId)),
    });

    commands.register('villager.showMenu', {
      run: async ({ villagerId, at }) => {
        this.closeTransientUi();
        const args = { villagerId };
        const name = view(villagerId)?.profile.name ?? 'Villager';
        const enabled = free(args);
        // Which of the leisure actions have somewhere to happen is the simulation's to say.
        const available = enabled ? await bridge.availableActions(villagerId, LEISURE_ACTIONS.map(([, id]) => id)).catch(() => []) : [];
        const stopAgent = commands.isEnabled('villager.interrupt', args);
        const stopTask = commands.isEnabled('villager.cancelTask', args);
        const worldItems: MenuItem[] = villagerMenuEntries(villagerId, available, 2 + (stopAgent ? 1 : 0) + (stopTask ? 1 : 0)).map((entry, i) => ({
          label: entry.label,
          enabled,
          separatorBefore: i === 0,
          run: () => commands.execute('world.submit', { request: entry.request }),
        }));
        this.deps.menu.open(
          at,
          [
            { label: 'Chat', enabled: true, run: () => commands.execute('villager.openChat', args) },
            { label: 'Settings', enabled: true, run: () => commands.execute('villager.openSettings', args) },
            ...(stopAgent ? [{ label: 'Stop', enabled: true, run: () => commands.execute('villager.interrupt', args) }] : []),
            ...worldItems,
            ...(stopTask ? [{ label: 'Stop what it is doing', enabled: true, run: () => commands.execute('villager.cancelTask', args) }] : []),
          ],
          enabled ? name : `${name} (busy with your work)`,
        );
      },
    });

    commands.register('maps.command', {
      run: async ({ command, reply }) => reply(await this.deps.bridge.mapCommand(command)),
    });
    commands.register('world.setTimeOfDay', {
      run: async ({ choice }) => {
        const reply = await bridge.setTimeOfDay(choice);
        if (!reply.ok) this.deps.toasts.show(reply.reason, 'refusal');
      },
    });
    commands.register('world.submit', {
      run: async ({ request }) => this.report(await bridge.submitIntent(request)),
    });

    commands.register('world.showMenu', {
      run: ({ at }) => {
        this.closeTransientUi();
        const entries = this.groundMenu(at);
        if (entries.length === 0) return;
        this.deps.menu.open(
          at,
          entries.map((entry) => ({ label: entry.label, enabled: true, run: () => commands.execute('world.submit', { request: entry.request }) })),
          'Nearest free villager',
        );
      },
    });

    commands.register('director.toggle', {
      run: () => {
        if (this.deps.directorPanel.isOpen) {
          this.deps.directorPanel.close();
          return;
        }
        this.closeTransientUi();
        this.closeSidePanels();
        this.deps.directorPanel.open();
      },
    });

    commands.register('director.command', {
      run: async ({ command }) => this.deps.director.set(await bridge.directorCommand(command)),
    });

    // The village library: its panel, the owner's own facts, and a notice when a villager adds one.
    commands.register('library.toggle', {
      run: () => {
        const panel = this.deps.libraryPanel;
        if (!panel) return;
        if (panel.isOpen) {
          panel.close();
          return;
        }
        this.closeTransientUi();
        this.closeSidePanels();
        panel.open();
      },
    });
    commands.register('library.command', {
      run: async ({ command }) => {
        const reply = await bridge.libraryCommand(command);
        this.deps.library?.set(reply.view);
        this.deps.libraryPanel?.showRefusal(reply.refusal);
      },
    });
    this.deps.library?.subscribe((update) => {
      if (update.addedBy !== undefined) this.deps.toasts.show(`${update.addedBy} added a fact to the library`, 'info');
    });

    // The town register: who lives in the village. Refusals come back as plain notices.
    const announce = (reply: VillagerChangeReply): void => this.deps.toasts.show(reply.ok ? reply.summary : reply.reason, reply.ok ? 'info' : 'refusal');
    commands.register('villager.add', { run: async () => announce(await bridge.addVillager()) });
    commands.register('villager.remove', { run: async ({ villagerId }) => announce(await bridge.removeVillager(villagerId)) });

    commands.register('villager.pickUp', {
      // Any villager can be picked up, asleep or working included; one at a time.
      isEnabled: ({ villagerId }) => this.carry === undefined && this.animalCarry === undefined && this.deps.world.villager(villagerId) !== undefined,
      run: async ({ villagerId, at }) => {
        this.closeTransientUi();
        const carry: Carry = { villagerId, screen: at, phase: 'held', dropTile: null };
        this.carry = carry;
        this.deps.scene.setCursor('grabbing');
        const reply = await bridge.pickUpVillager(villagerId);
        if (!reply.ok && this.carry === carry) {
          this.carry = undefined;
          this.deps.scene.setCursor('');
          this.deps.toasts.show(reply.reason, 'refusal');
        }
      },
    });
    commands.register('animal.pickUp', {
      isEnabled: ({ animalId }) => this.carry === undefined && this.animalCarry === undefined && this.deps.world.animal(animalId) !== undefined,
      run: async ({ animalId, at }) => {
        this.closeTransientUi();
        const carry: AnimalCarry = { animalId, screen: at, phase: 'held', dropTile: null };
        this.animalCarry = carry;
        this.deps.scene.setCursor('grabbing');
        const reply = await bridge.pickUpAnimal(animalId);
        if (!reply.ok && this.animalCarry === carry) {
          this.animalCarry = undefined;
          this.deps.scene.setCursor('');
          this.deps.toasts.show(reply.reason, 'refusal');
        }
      },
    });
    commands.register('animal.showMenu', {
      run: ({ animalId, at }) => {
        this.closeTransientUi();
        const track = this.deps.world.animal(animalId);
        if (!track) return;
        const tile = track.motion.restingTile;
        this.deps.menu.open(
          at,
          animalWorldActions(tile).map((entry) => ({ label: entry.label, enabled: true, run: () => commands.execute('world.submit', { request: entry.request }) })),
          'Nearest free villager',
        );
      },
    });
    commands.register('villager.carry', {
      run: ({ at }) => {
        if (this.carry?.phase === 'held') this.carry.screen = at;
        if (this.animalCarry?.phase === 'held') this.animalCarry.screen = at;
      },
    });
    commands.register('villager.drop', {
      run: ({ at }) => {
        const animal = this.animalCarry;
        if (animal?.phase === 'held') {
          animal.screen = at;
          const where = this.camera.screenToWorld(at);
          this.letGoAnimal(tileAt({ x: where.x, y: where.y + CARRY_HANG }));
          return;
        }
        const carry = this.carry;
        if (!carry || carry.phase !== 'held') return;
        carry.screen = at;
        const pointer = this.camera.screenToWorld(at);
        const hand = tileAt({ x: pointer.x, y: pointer.y + CARRY_HANG });
        const target = this.shareTargetAt(at, carry.villagerId);
        const targetTile = target ? this.deps.world.villager(target.id)?.motion.restingTile : undefined;
        if (!target || !targetTile) {
          this.letGo(hand);
          return;
        }
        // Not on the target's own tile: beside it. With no free tile in reach, the simulation picks the nearest one.
        const beside = freeTileBeside(targetTile, hand, (candidate) => canDropOn(this.deps.world, carry.villagerId, candidate));
        this.letGo(beside ?? targetTile, target.id);
      },
    });
    commands.register('villager.cancelCarry', { run: () => (this.animalCarry ? this.letGoAnimal(null) : this.letGo(null)) });

    commands.register('camera.zoom', {
      run: ({ at, factor, direct }) => {
        this.lastInputAt = this.deps.localNow();
        const smooth = !this.deps.reducedMotion();
        this.camera.zoomBy(at, factor, this.deps.localNow(), smooth && !direct, smooth);
      },
    });
    commands.register('camera.zoomStep', { run: ({ direction }) => this.zoomToLevel(steppedLevel(this.camera.targetZoom, direction)) });
    commands.register('camera.zoomReset', { run: () => this.zoomToLevel(START_ZOOM) });
    commands.register('camera.pan', { run: ({ dx, dy }) => this.camera.drag(dx, dy, this.deps.localNow()) });
    commands.register('camera.panEnd', { run: () => this.camera.release(this.deps.localNow(), !this.deps.reducedMotion()) });

    commands.register('ui.dismiss', { run: () => this.closeTransientUi() });
    this.registerEditorCommands();
  }

  private registerEditorCommands(): void {
    const { commands, editor, editorPanel, editorButton, confirm } = this.deps;
    const tileOf = (at: ScreenPoint): TilePoint | undefined => {
      const tile = tileAt(this.camera.screenToWorld(at));
      return this.deps.world.inBounds(tile.x, tile.y) ? tile : undefined;
    };

    commands.register('editor.toggle', {
      run: () => {
        this.lastInputAt = this.deps.localNow();
        if (editorPanel.isOpen) {
          editorPanel.close();
          return;
        }
        this.closeTransientUi();
        this.closeSidePanels();
        editorPanel.open();
        editor.setActive(true);
        editorButton.setOpen(true);
      },
    });
    commands.register('editor.setTool', { run: ({ tool }) => editor.setTool(tool) });
    commands.register('editor.chooseEntry', {
      run: ({ placeableId }) => {
        this.closeTransientUi();
        editor.chooseEntry(placeableId);
      },
    });
    const putAway = (): void => {
      confirm.close();
      if (!editor.cancelErase()) editor.dropEntry();
    };
    commands.register('editor.escape', { isEnabled: () => editor.active && (editor.chosen !== undefined || editor.pendingErase !== undefined), run: putAway });
    commands.register('editor.dropEntry', { run: putAway });
    commands.register('editor.setShape', { run: ({ mode }) => editor.setShape(mode) });
    commands.register('editor.click', {
      isEnabled: () => editor.active,
      run: ({ at }) => {
        if (editor.tool === 'place') {
          const tile = tileOf(at);
          if (tile) editor.placeAt(tile);
        } else if (editor.tool === 'erase') {
          const animalId = this.animalAt(at);
          const feature = this.featureUnder(at);
          if (animalId) editor.eraseAnimal(animalId);
          else if (feature && editor.erase(feature) === 'confirm') this.askBeforeErasing(at);
        }
      },
    });
    commands.register('editor.drawStart', { isEnabled: () => editor.active, run: ({ at }) => editor.drawStart(this.clampedTile(at)) });
    commands.register('editor.drawMove', { run: ({ at }) => editor.drawMove(this.clampedTile(at)) });
    commands.register('editor.drawEnd', { run: ({ at }) => editor.drawEnd(this.clampedTile(at)) });
    commands.register('editor.cancelDraw', { run: () => editor.cancelDraw() });

    commands.register('editor.grab', {
      isEnabled: () => editor.active,
      run: ({ at }) => {
        const feature = this.featureUnder(at);
        const tile = tileOf(at);
        if (!feature || !tile) return;
        this.closeTransientUi();
        this.grabWorld = this.camera.screenToWorld(at);
        this.lastPointerWorld = this.grabWorld;
        this.liftOffset = { x: 0, y: 0 };
        this.liftGlide = undefined;
        editor.grabStart(feature, tile);
      },
    });
    commands.register('editor.grabMove', { run: ({ at }) => editor.grabMove(this.clampedTile(at)) });
    commands.register('editor.grabDrop', {
      run: ({ at }) => {
        this.lastPointerWorld = this.camera.screenToWorld(at);
        editor.grabDrop(tileOf(at) ? this.clampedTile(at) : undefined);
      },
    });
    commands.register('editor.cancelGrab', { run: () => editor.cancelGrab() });

    commands.register('editor.confirmErase', { run: ({ whole }) => editor.confirmErase(whole) });
    commands.register('editor.cancelErase', { run: () => void editor.cancelErase() });
    commands.register('editor.undo', { run: () => editor.undo() });
    commands.register('editor.finishNow', { run: () => editor.finishNow() });
  }

  /** The small question before removing a building or a construction site, next to where it was clicked. */
  private askBeforeErasing(at: ScreenPoint): void {
    const { commands, editor, confirm } = this.deps;
    const pending = editor.pendingErase;
    if (!pending) return;
    confirm.open(at, `Remove the ${pending.label}?`, [
      { label: 'Remove', kind: 'danger', run: () => commands.execute('editor.confirmErase', { whole: false }) },
      ...(pending.siblings > 0 ? [{ label: `Remove all ${pending.siblings + 1} pieces`, kind: 'danger' as const, run: () => commands.execute('editor.confirmErase', { whole: true }) }] : []),
      { label: 'Keep', kind: 'plain', run: () => commands.execute('editor.cancelErase', {}) },
    ]);
  }

  /** Puts away what the editor had half done: a question being asked, a feature in the hand. */
  private closeEditorUi(): void {
    this.deps.confirm.close();
    this.deps.editor.cancelErase();
  }

  /** Goes to a whole zoom level around the middle of the part of the window the panels leave open. */
  private zoomToLevel(level: number): void {
    const viewport = this.deps.scene.viewportSize;
    const open = Math.max(0, viewport.width - this.coveredRight(viewport.width));
    this.lastInputAt = this.deps.localNow();
    this.camera.zoomToLevel({ x: (open > 0 ? open : viewport.width) / 2, y: viewport.height / 2 }, level, this.deps.localNow(), !this.deps.reducedMotion());
  }

  /** What can be done on whatever is under a screen point: a tree, a rock, water, open ground. */
  private groundMenu(at: ScreenPoint): { label: string; request: WorldIntentRequest }[] {
    const { world, scene } = this.deps;
    const point = this.camera.screenToWorld(at);
    const feature = scene.featureAt(point);
    const tile = feature ? { x: feature.x, y: feature.y } : tileAt(point);
    if (!world.inBounds(tile.x, tile.y)) return [];
    const onTile = feature ?? world.featureAt(tile.x, tile.y);
    return groundWorldActions({
      x: tile.x,
      y: tile.y,
      water: world.waterAt(tile.x, tile.y),
      feature: onTile,
      kind: onTile ? world.kind(onTile.kind) : undefined,
    });
  }

  private report(reply: { accepted: true; summary: string } | { accepted: false; reason: string }): void {
    if (reply.accepted) {
      this.deps.toasts.show(/[.!?]$/.test(reply.summary) ? reply.summary : `${reply.summary}.`, 'info');
    } else {
      this.deps.toasts.show(reply.reason, 'refusal');
    }
  }

  private closeSidePanels(): void {
    this.deps.chat.close();
    this.deps.settings.close();
    this.deps.directorPanel.close();
    this.deps.editorPanel.close();
    this.deps.libraryPanel?.close();
  }

  /** Closes menus, pop-ups, the conversation bubble and hover bubbles. Panels stay open. */
  private closeTransientUi(): void {
    this.deps.menu.close();
    this.deps.wakePopup.close();
    this.deps.share.close();
    this.closeEditorUi();
    this.deps.conversation.close();
    for (const slot of this.slots.values()) {
      slot.inspection = undefined;
    }
  }
}

/** A small stable number per villager id, for choosing its poses. */
function hashId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0;
  return Math.abs(h);
}
