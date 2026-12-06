import type { AppBridge, TilePoint, VillagerActivity, VillagerId, VillagerView, WorldIntentRequest } from '@agent-village/protocol';
import type { LookComposer, LookSheet } from '../art/look-composer.js';
import type { GameAnimation } from '../art/manifest.js';
import { anchorAttention, freshAttention, updateAttention, type AttentionState } from '../game/attention.js';
import { CARRY_HANG, CARRY_LIFT, canDropOn, edgeScroll } from '../game/carry.js';
import { Camera } from '../game/camera.js';
import type { DirectorState } from '../game/director-state.js';
import { choosePose, PoseSwitcher, type ActionClips, type AgentPose, type PoseChoice } from '../game/villager-animator.js';
import type { VillageState } from '../game/village-state.js';
import { groundWorldActions, villagerWorldActions } from '../game/world-actions.js';
import { feetPixel, isOldVillager, tileAt, villagerBounds, TILE_PX, VILLAGER_BODY, type Vec2 } from '../game/world-geometry.js';
import type { WorldState } from '../game/world-state.js';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import type { PointerSource, ScreenPoint } from '../input/pointer-source.js';
import type { HitTester } from '../input/standalone-bindings.js';
import type { VillageScene } from '../scene/village-scene.js';
import type { ChatPanel } from '../ui/chat-panel.js';
import type { ContextMenu, MenuItem } from '../ui/context-menu.js';
import type { ConversationBubble } from '../ui/conversation-bubble.js';
import { latestResult } from '../ui/conversation-model.js';
import type { DirectorPanel } from '../ui/director-panel.js';
import type { SettingsPanel } from '../ui/settings-panel.js';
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
  readonly animations: Readonly<Record<string, GameAnimation>>;
  /** Which animation and tool each action uses (the manifest's `characters.actions`). */
  readonly actions?: ActionClips;
  readonly commands: CommandRegistry<VillageCommands>;
  readonly pointer: PointerSource;
  /** Layer for the passive per-villager speech bubbles. */
  readonly bubbleLayer: HTMLElement;
  readonly conversation: ConversationBubble;
  readonly menu: ContextMenu;
  readonly wakePopup: WakePopup;
  readonly chat: ChatPanel;
  readonly settings: SettingsPanel;
  readonly directorPanel: DirectorPanel;
  readonly toasts: Toasts;
  /** Wall-clock time, for "last active" ages. */
  readonly now: () => number;
  /** Monotonic local time, for throttles and timers. */
  readonly localNow: () => number;
  /** Whether the user asked the system for less motion: the camera then never glides. */
  readonly reducedMotion: () => boolean;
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
  private carry: Carry | undefined;

  constructor(private readonly deps: VillageAppDeps) {
    deps.state.subscribe(() => this.syncWithState());
    deps.world.subscribe({ population: () => this.syncWithState(), reset: () => this.syncWithState() });
    deps.pointer.subscribe({
      move: () => (this.lastInputAt = deps.localNow()),
      down: () => {
        this.lastInputAt = deps.localNow();
        // A press on the map catches a map that is still coasting.
        this.camera.halt();
      },
    });
    this.registerCommands();
    this.syncWithState();
  }

  /** Advances and draws one frame. Called by the render loop. */
  frame(deltaMs: number): void {
    const { scene, pointer, conversation, world } = this.deps;
    const viewport = scene.viewportSize;
    this.camera.advance(this.deps.localNow());
    // The part of the window not hidden by an open side panel: the villager being talked to and
    // its bubble are kept inside it.
    const open = { width: Math.max(0, viewport.width - this.coveredRight(viewport.width)), height: viewport.height };
    const pointerScreen = pointer.position();
    const cursor = pointerScreen ? this.camera.screenToWorld(pointerScreen) : undefined;
    const cursorTile = cursor && world.inBounds(Math.floor(cursor.x / TILE_PX), Math.floor(cursor.y / TILE_PX)) ? tileAt(cursor) : undefined;
    const simNow = world.simNow();
    const localNow = this.deps.localNow();
    const wallNow = new Date(this.deps.now());
    this.fishing.length = 0;
    if (this.carry?.phase === 'held') {
      // Held near a window edge, the view scrolls so the villager can go anywhere on the map.
      const scroll = edgeScroll(this.carry.screen, viewport, deltaMs);
      if (scroll.dx !== 0 || scroll.dy !== 0) this.camera.panBy(-scroll.dx, -scroll.dy);
    }
    for (const slot of this.slots.values()) {
      if (this.carry?.villagerId === slot.id) {
        this.drawCarried(slot, this.carry, localNow);
      } else {
        this.drawVillager(slot, simNow, localNow, wallNow, cursorTile, cursor);
      }
    }
    if (!this.carry) {
      scene.showDropMarker(undefined);
      scene.setCursor(pointerScreen && this.villagerAt(pointerScreen) ? 'grab' : '');
    }
    scene.drawEffects(localNow, this.fishing);
    this.updateCamera(viewport, open);
    for (const slot of this.slots.values()) {
      this.updateBubble(slot, deltaMs, pointerScreen);
    }
    const talking = conversation.openFor;
    const talkingSlot = talking ? this.slots.get(talking) : undefined;
    if (talkingSlot?.placed) {
      conversation.place(this.headAnchor(talkingSlot.feet), this.feetAnchor(talkingSlot.feet), open);
    }
    scene.applyCamera(this.camera);
    scene.render();
  }

  /** True when the loop should run at full rate. */
  isActive(): boolean {
    if (this.carry || this.deps.localNow() - this.lastInputAt < ACTIVE_AFTER_INPUT_MS) {
      return true;
    }
    if (this.camera.animating) {
      return true;
    }
    // Anyone walking needs smooth steps, whatever the agent behind it is doing.
    const simNow = this.deps.world.simNow();
    for (const track of this.deps.world.villagers()) {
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
    if (action && action.animation === 'fish' && action.target && !sample.moving) {
      this.fishing.push(action.target);
    }
    choosePose(
      {
        nowMs: simNow,
        moving: sample.moving,
        facing,
        action,
        agent: this.agentPose(slot.id, activity),
        hopStartMs: slot.attention?.hopStartMs ?? null,
        seed: slot.seed,
      },
      this.deps.animations,
      this.pose,
      this.deps.actions,
    );
    slot.poses.apply(this.pose, this.deps.animations, simNow);
    const sheet = slot.sheet;
    const frame = sheet?.frame(this.pose.animation, this.pose.tool, this.pose.direction, this.pose.frame) ?? sheet?.frame('idle', null, this.pose.direction, 0);
    const dormant = activity === 'dormant';
    scene.drawVillager(slot.id, { feet: slot.feet, frame, sleeping: dormant, old: dormant && isOldVillager(view.profile.lastActiveAt, wallNow) }, localNow);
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
    scene.drawVillager(slot.id, { feet, frame: body, shadow, lift: held ? CARRY_LIFT : 0, onTop: held, sleeping: view?.activity === 'dormant', old: false }, localNow);
    if (held) {
      const tile = tileAt(feet);
      scene.showDropMarker({ tile, valid: canDropOn(world, slot.id, tile) });
    } else {
      scene.showDropMarker(undefined);
    }
  }

  /** Lets go of the carried villager: on `tile`, or back where it came from when null. */
  private letGo(tile: TilePoint | null): void {
    const carry = this.carry;
    if (!carry || carry.phase !== 'held') return;
    carry.phase = 'dropping';
    carry.dropTile = tile;
    this.deps.scene.showDropMarker(undefined);
    const villagerId = carry.villagerId;
    this.deps.bridge
      .dropVillager(villagerId, tile)
      .then((reply) => {
        if (reply.outcome !== 'placed' && tile !== null && reply.reason) {
          this.deps.toasts.show(reply.reason, 'refusal');
        }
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

  private updateCamera(viewport: { width: number; height: number }, open: { width: number; height: number }): void {
    if (viewport.width <= 0 || viewport.height <= 0) {
      return;
    }
    const { width, height } = this.deps.scene.worldPixels;
    if (!this.centred && width > 0) {
      const centre = this.deps.world.centre;
      this.camera.centerOn(feetPixel(centre.x, centre.y), viewport.width, viewport.height);
      this.centred = true;
    }
    // Keep the villager the user is talking to on screen and out from under a side panel.
    const focus = this.deps.conversation.openFor ?? this.deps.chat.openFor;
    const focusSlot = focus ? this.slots.get(focus) : undefined;
    if (focusSlot?.placed && open.width > 0) {
      this.camera.panToShow(focusSlot.feet, open.width, open.height, FOCUS_MARGIN);
    }
    // Every frame rather than per command, so window resizes and panels opening are covered too.
    this.camera.keepInView({ minX: 0, minY: 0, maxX: width, maxY: height }, open.width > 0 ? open.width : viewport.width, viewport.height);
  }

  private coveredRight(viewportWidth: number): number {
    return Math.max(
      this.deps.chat.coveredWidth(viewportWidth),
      this.deps.settings.coveredWidth(viewportWidth),
      this.deps.directorPanel.coveredWidth(viewportWidth),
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
    commands.register('credentials.save', { run: async ({ key }) => void (await bridge.setApiKey(key)) });
    commands.register('credentials.clear', { run: async () => void (await bridge.clearApiKey()) });

    // Village life only for a villager with nothing on its mind: agent work takes priority.
    const free = ({ villagerId }: { villagerId: VillagerId }): boolean => activityOf(villagerId) === 'idle';
    commands.register('villager.cancelTask', {
      isEnabled: (args) => free(args) && this.deps.world.villager(args.villagerId)?.task !== null,
      run: async ({ villagerId }) => this.report(await bridge.cancelTask(villagerId)),
    });

    commands.register('villager.showMenu', {
      run: ({ villagerId, at }) => {
        this.closeTransientUi();
        const args = { villagerId };
        const name = view(villagerId)?.profile.name ?? 'Villager';
        const enabled = free(args);
        const worldItems: MenuItem[] = villagerWorldActions(villagerId).map((entry, i) => ({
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
            {
              label: 'Stop',
              enabled: commands.isEnabled('villager.interrupt', args),
              run: () => commands.execute('villager.interrupt', args),
            },
            ...worldItems,
            {
              label: 'Stop what it is doing',
              enabled: commands.isEnabled('villager.cancelTask', args),
              run: () => commands.execute('villager.cancelTask', args),
            },
          ],
          enabled ? name : `${name} (busy with your work)`,
        );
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

    commands.register('villager.pickUp', {
      // Any villager can be picked up, asleep or working included; one at a time.
      isEnabled: ({ villagerId }) => this.carry === undefined && this.deps.world.villager(villagerId) !== undefined,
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
    commands.register('villager.carry', {
      run: ({ at }) => {
        if (this.carry?.phase === 'held') this.carry.screen = at;
      },
    });
    commands.register('villager.drop', {
      run: ({ at }) => {
        const carry = this.carry;
        if (!carry || carry.phase !== 'held') return;
        carry.screen = at;
        const pointer = this.camera.screenToWorld(at);
        this.letGo(tileAt({ x: pointer.x, y: pointer.y + CARRY_HANG }));
      },
    });
    commands.register('villager.cancelCarry', { run: () => this.letGo(null) });

    commands.register('camera.zoomIn', { run: ({ at }) => this.zoom(at, 'in') });
    commands.register('camera.zoomOut', { run: ({ at }) => this.zoom(at, 'out') });
    commands.register('camera.pan', { run: ({ dx, dy }) => this.camera.drag(dx, dy, this.deps.localNow()) });
    commands.register('camera.panEnd', { run: () => this.camera.release(this.deps.localNow(), !this.deps.reducedMotion()) });

    commands.register('ui.dismiss', { run: () => this.closeTransientUi() });
  }

  private zoom(at: ScreenPoint, direction: 'in' | 'out'): void {
    if (this.deps.reducedMotion()) this.camera.zoomAt(at, direction);
    else this.camera.glideZoomAt(at, direction, this.deps.localNow());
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
  }

  /** Closes menus, pop-ups, the conversation bubble and hover bubbles. Panels stay open. */
  private closeTransientUi(): void {
    this.deps.menu.close();
    this.deps.wakePopup.close();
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
