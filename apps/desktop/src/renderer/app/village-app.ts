import type { VillageBridge, VillagerId, VillagerView } from '@agent-village/protocol';
import { Camera } from '../game/camera.js';
import { VillagerActor, actorBounds, isOldVillager, type ActorPose, type WorldBounds } from '../game/villager-actor.js';
import type { VillageState } from '../game/village-state.js';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import type { PointerSource, ScreenPoint } from '../input/pointer-source.js';
import type { HitTester } from '../input/standalone-bindings.js';
import type { VillageScene } from '../scene/village-scene.js';
import type { ChatPanel } from '../ui/chat-panel.js';
import type { ContextMenu } from '../ui/context-menu.js';
import type { ConversationBubble } from '../ui/conversation-bubble.js';
import { latestResult } from '../ui/conversation-model.js';
import type { SettingsPanel } from '../ui/settings-panel.js';
import { SpeechBubble } from '../ui/speech-bubble.js';
import type { WakePopup } from '../ui/wake-popup.js';

/** Where villagers roam. The camera always keeps it in view; the ground extends past it to fill the window. */
export const WORLD_BOUNDS: WorldBounds = { minX: 0, minY: 0, maxX: 384, maxY: 256 };

/** A hover bubble stays this long after the pointer leaves both villager and bubble. */
const INSPECT_LINGER_MS = 1500;
/** Pointer input keeps the loop at full rate for this long. */
const ACTIVE_AFTER_INPUT_MS = 1500;
/** Space between the sprite and a bubble above its head or below its feet, in screen pixels. */
const HEAD_ROOM = 6;
/** The drop shadow under a villager's feet reaches this far below them, in world pixels. */
const SHADOW_DEPTH = 2;
/** How far inside the uncovered area the focused villager is kept, in screen pixels. */
const FOCUS_MARGIN = 48;

interface Inspection {
  readonly kind: 'approval' | 'result';
  /** The result text is captured when opened, so it survives the villager going idle. */
  readonly resultText: string;
  awayMs: number;
}

/** Per-villager view objects. */
interface VillagerSlot {
  readonly actor: VillagerActor;
  readonly bubble: SpeechBubble;
  pose: ActorPose;
  inspection: Inspection | undefined;
}

export interface VillageAppDeps {
  readonly bridge: VillageBridge;
  readonly state: VillageState;
  readonly scene: VillageScene;
  readonly commands: CommandRegistry<VillageCommands>;
  readonly pointer: PointerSource;
  /** Layer for the passive per-villager speech bubbles. */
  readonly bubbleLayer: HTMLElement;
  readonly conversation: ConversationBubble;
  readonly menu: ContextMenu;
  readonly wakePopup: WakePopup;
  readonly chat: ChatPanel;
  readonly settings: SettingsPanel;
  readonly now: () => number;
  readonly random: () => number;
}

/**
 * The village view's game logic: keeps an actor per villager in step with app state, defines
 * what every command does, and draws each frame. It reads input only as commands and through
 * PointerSource, so a different host can drive it with different bindings.
 */
export class VillageApp implements HitTester {
  readonly camera = new Camera(3);
  private readonly slots = new Map<VillagerId, VillagerSlot>();
  /** Villagers whose result was seen and already reported, so it is reported once. */
  private readonly seenReported = new Set<VillagerId>();
  private lastInputAt = Number.NEGATIVE_INFINITY;
  private centred = false;

  constructor(private readonly deps: VillageAppDeps) {
    deps.state.subscribe(() => this.syncWithState());
    deps.pointer.subscribe({ move: () => (this.lastInputAt = deps.now()), down: () => (this.lastInputAt = deps.now()) });
    this.registerCommands();
    this.syncWithState();
  }

  /** Advances and draws one frame. Called by the render loop. */
  frame(deltaMs: number): void {
    const { scene, pointer, conversation } = this.deps;
    const viewport = scene.viewportSize;
    // The part of the window not hidden by an open side panel: the villager being talked to and
    // its bubble are kept inside it.
    const open = { width: Math.max(0, viewport.width - this.coveredRight(viewport.width)), height: viewport.height };
    const pointerScreen = pointer.position();
    const cursor = pointerScreen ? this.camera.screenToWorld(pointerScreen) : undefined;
    for (const [id, slot] of this.slots) {
      slot.actor.update(deltaMs, cursor);
      slot.pose = slot.actor.pose();
      scene.setPose(id, slot.pose);
    }
    this.updateCamera(viewport, open);
    for (const [id, slot] of this.slots) {
      this.updateBubble(id, slot, deltaMs, pointerScreen);
    }
    const talking = conversation.openFor;
    const talkingSlot = talking ? this.slots.get(talking) : undefined;
    if (talkingSlot) {
      conversation.place(this.headAnchor(talkingSlot.pose), this.feetAnchor(talkingSlot.pose), open);
    }
    scene.applyCamera(this.camera);
    scene.render();
  }

  private updateCamera(viewport: { width: number; height: number }, open: { width: number; height: number }): void {
    if (viewport.width <= 0 || viewport.height <= 0) {
      return;
    }
    if (!this.centred) {
      this.camera.centerOn({ x: (WORLD_BOUNDS.minX + WORLD_BOUNDS.maxX) / 2, y: (WORLD_BOUNDS.minY + WORLD_BOUNDS.maxY) / 2 }, viewport.width, viewport.height);
      this.centred = true;
    }
    // Keep the villager the user is talking to on screen and out from under a side panel.
    const focus = this.deps.conversation.openFor ?? this.deps.chat.openFor;
    const focusSlot = focus ? this.slots.get(focus) : undefined;
    if (focusSlot && open.width > 0) {
      this.camera.panToShow(focusSlot.pose.position, open.width, open.height, FOCUS_MARGIN);
    }
    // Every frame rather than per command, so window resizes and panels opening are covered too.
    this.camera.keepInView(WORLD_BOUNDS, open.width > 0 ? open.width : viewport.width, viewport.height);
  }

  private coveredRight(viewportWidth: number): number {
    return Math.max(this.deps.chat.coveredWidth(viewportWidth), this.deps.settings.coveredWidth(viewportWidth));
  }

  /** True when the loop should run at full rate. */
  isActive(): boolean {
    if (this.deps.now() - this.lastInputAt < ACTIVE_AFTER_INPUT_MS) {
      return true;
    }
    return this.deps.state.current.villagers.some((v) => v.activity !== 'idle' && v.activity !== 'dormant');
  }

  villagerAt(point: ScreenPoint): VillagerId | undefined {
    let best: { id: VillagerId; y: number } | undefined;
    for (const [id, slot] of this.slots) {
      const bounds = actorBounds(slot.pose);
      const topLeft = this.camera.worldToScreen({ x: bounds.minX, y: bounds.minY });
      const bottomRight = this.camera.worldToScreen({ x: bounds.maxX, y: bounds.maxY });
      // A little slack makes a tiny sprite easier to hit at low zoom.
      const slack = 3;
      const inside =
        point.x >= topLeft.x - slack && point.x <= bottomRight.x + slack && point.y >= topLeft.y - slack && point.y <= bottomRight.y + slack;
      // Of overlapping villagers, the one drawn in front wins.
      if (inside && (!best || slot.pose.position.y > best.y)) {
        best = { id, y: slot.pose.position.y };
      }
    }
    return best?.id;
  }

  private syncWithState(): void {
    const { villagers } = this.deps.state.current;
    const now = new Date(this.deps.now());
    villagers.forEach((view, index) => {
      let slot = this.slots.get(view.profile.id);
      if (!slot) {
        const actor = new VillagerActor({
          home: { x: (WORLD_BOUNDS.maxX / 2) + index * 32, y: WORLD_BOUNDS.maxY / 2 },
          bounds: { minX: 8, minY: 20, maxX: WORLD_BOUNDS.maxX - 8, maxY: WORLD_BOUNDS.maxY - 4 },
          random: this.deps.random,
        });
        slot = { actor, bubble: new SpeechBubble(this.deps.bubbleLayer), pose: actor.pose(), inspection: undefined };
        this.slots.set(view.profile.id, slot);
      }
      slot.actor.setActivity(view.activity, isOldVillager(view.profile.lastActiveAt, now));
      this.acknowledgeIfSeen(view);
    });
    const ids = villagers.map((v) => v.profile.id);
    for (const [id, slot] of this.slots) {
      if (!ids.includes(id)) {
        slot.bubble.element.remove();
        this.slots.delete(id);
      }
    }
    this.deps.scene.syncVillagers(ids);
  }

  /**
   * A result that finishes while its conversation is on screen has been seen: the villager need
   * not run over and ask for attention.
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

  private headAnchor(pose: ActorPose): ScreenPoint {
    const bounds = actorBounds(pose);
    return this.camera.worldToScreen({ x: pose.position.x, y: bounds.minY - HEAD_ROOM / this.camera.zoom });
  }

  private feetAnchor(pose: ActorPose): ScreenPoint {
    // Measured from the ground, not the (possibly hopping) feet, and below the shadow, so a bubble
    // placed under the villager never overlaps any of it.
    return this.camera.worldToScreen({ x: pose.position.x, y: pose.position.y + SHADOW_DEPTH + HEAD_ROOM / this.camera.zoom });
  }

  private updateBubble(id: VillagerId, slot: VillagerSlot, deltaMs: number, pointer: ScreenPoint | undefined): void {
    const view = this.deps.state.villager(id);
    const { bubble } = slot;
    bubble.moveTo(this.headAnchor(slot.pose));

    if (!view || this.deps.conversation.openFor === id) {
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
        if (slot) {
          conversation.place(this.headAnchor(slot.pose), this.feetAnchor(slot.pose), this.deps.scene.viewportSize);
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
        this.deps.settings.close();
        chat.open(villagerId);
        acknowledge(villagerId);
      },
    });

    commands.register('villager.openSettings', {
      run: ({ villagerId }) => {
        this.closeTransientUi();
        chat.close();
        this.deps.settings.open(villagerId);
      },
    });

    commands.register('villager.update', { run: ({ villagerId, patch }) => bridge.updateVillager(villagerId, patch) });
    commands.register('credentials.save', { run: async ({ key }) => void (await bridge.setApiKey(key)) });
    commands.register('credentials.clear', { run: async () => void (await bridge.clearApiKey()) });

    commands.register('villager.showMenu', {
      run: ({ villagerId, at }) => {
        this.closeTransientUi();
        const args = { villagerId };
        this.deps.menu.open(at, [
          { label: 'Chat', enabled: true, run: () => commands.execute('villager.openChat', args) },
          { label: 'Settings', enabled: true, run: () => commands.execute('villager.openSettings', args) },
          {
            label: 'Stop',
            enabled: commands.isEnabled('villager.interrupt', args),
            run: () => commands.execute('villager.interrupt', args),
          },
        ]);
      },
    });

    commands.register('camera.zoomIn', { run: ({ at }) => this.camera.zoomAt(at, 'in') });
    commands.register('camera.zoomOut', { run: ({ at }) => this.camera.zoomAt(at, 'out') });
    commands.register('camera.pan', { run: ({ dx, dy }) => this.camera.panBy(dx, dy) });

    commands.register('ui.dismiss', { run: () => this.closeTransientUi() });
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
