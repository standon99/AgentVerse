import type { VillagerId } from '@agent-village/protocol';
import type { CommandRegistry } from './command-registry.js';
import type { VillageCommands } from './commands.js';
import { ClickSequence } from './click-sequence.js';
import { PointerGesture, type Gesture } from './pointer-gesture.js';
import type { PointerButton, PointerSource, ScreenPoint } from './pointer-source.js';

/** Finds the villager drawn under a screen point. Implemented by the scene. */
export interface HitTester {
  villagerAt(point: ScreenPoint): VillagerId | undefined;
}

/** Keyboard keys the game cares about, independent of where they come from. */
export interface KeySource {
  onKey(listener: (key: string) => void): () => void;
}

export class DomKeySource implements KeySource {
  constructor(private readonly target: Document) {}

  onKey(listener: (key: string) => void): () => void {
    const handler = (event: KeyboardEvent): void => {
      // Letters typed into a field are text, not shortcuts. Escape still closes things.
      if (event.key !== 'Escape' && (isEditable(event.target) || event.ctrlKey || event.metaKey || event.altKey)) {
        return;
      }
      // A letter shortcut may open a panel and focus a text field in the same instant; without
      // this the browser would then type that letter into the field.
      if (event.key.length === 1) {
        event.preventDefault();
      }
      listener(event.key);
    };
    this.target.addEventListener('keydown', handler);
    return () => this.target.removeEventListener('keydown', handler);
  }
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

/**
 * Standalone-window input bindings:
 * - left-click a villager: `villager.primary`; left-click empty ground: `ui.dismiss`
 * - double-click a villager: `villager.openChat`. The first click is not delayed to wait for a
 *   possible second one: it runs `villager.primary` at once (opening the bubble), and the second
 *   click opens the chat window, which replaces the bubble.
 * - left-drag on empty ground: `camera.pan`
 * - left-drag a villager: `villager.pickUp`, then `villager.carry` while moving and
 *   `villager.drop` on release; Escape while carrying: `villager.cancelCarry`
 * - right-click a villager: `villager.showMenu`; right-click the ground: `world.showMenu`
 * - hovering onto a villager: `villager.inspect`
 * - wheel: `camera.zoomIn` / `camera.zoomOut` around the pointer
 * - Escape: `ui.dismiss`; T: `director.toggle` (the town hall)
 */
export class StandaloneBindings {
  private readonly gesture = new PointerGesture();
  private hovered: VillagerId | undefined;
  private readonly unsubscribers: (() => void)[] = [];
  private lastInputAt = Number.NEGATIVE_INFINITY;
  private readonly clicks = new ClickSequence();

  constructor(
    private readonly pointer: PointerSource,
    private readonly keys: KeySource,
    private readonly hits: HitTester,
    private readonly commands: CommandRegistry<VillageCommands>,
    private readonly now: () => number,
  ) {}

  attach(): void {
    this.unsubscribers.push(
      this.pointer.subscribe({
        move: (point) => this.onMove(point),
        down: (point, button) => this.onDown(point, button),
        up: (point, button) => this.onUp(point, button),
        zoom: (point, direction) => {
          this.touch();
          this.commands.execute(direction === 'in' ? 'camera.zoomIn' : 'camera.zoomOut', { at: point });
        },
        leave: () => {
          this.hovered = undefined;
        },
      }),
      this.keys.onKey((key) => {
        if (key === 'Escape') {
          if (this.gesture.carrying) {
            this.run(this.gesture.cancel());
          } else {
            this.commands.execute('ui.dismiss', {});
          }
        } else if (key === 't' || key === 'T') {
          this.commands.execute('director.toggle', {});
        }
      }),
    );
  }

  detach(): void {
    this.unsubscribers.splice(0).forEach((unsubscribe) => unsubscribe());
  }

  /** Time of the last pointer input, for the render loop's frame-rate choice. */
  get lastInputTime(): number {
    return this.lastInputAt;
  }

  /**
   * Re-checks what is under a still pointer. Villagers move on their own (one may walk up to
   * the cursor), so hover can begin without the pointer moving. Call once per frame.
   */
  refreshHover(): void {
    const point = this.pointer.position();
    if (point && !this.gesture.pressed) {
      this.updateHover(point);
    }
  }

  private touch(): void {
    this.lastInputAt = this.now();
  }

  private onMove(point: ScreenPoint): void {
    this.touch();
    if (!this.gesture.pressed) {
      this.updateHover(point);
      return;
    }
    this.run(this.gesture.move(point));
  }

  private onDown(point: ScreenPoint, button: PointerButton): void {
    this.touch();
    this.run(this.gesture.down(point, button, button === 'primary' ? this.hits.villagerAt(point) : undefined));
  }

  private onUp(point: ScreenPoint, button: PointerButton): void {
    this.touch();
    this.run(this.gesture.up(point, button));
  }

  private run(gestures: readonly Gesture[]): void {
    for (const gesture of gestures) {
      switch (gesture.kind) {
        case 'click':
          this.click(gesture.at, gesture.button);
          break;
        case 'pan':
          this.commands.execute('camera.pan', { dx: gesture.dx, dy: gesture.dy });
          break;
        case 'pan-end':
          this.commands.execute('camera.panEnd', {});
          break;
        case 'pick':
          // A drag is not a click: it must not pair with a click before it into a double-click.
          this.clicks.reset();
          this.commands.execute('villager.pickUp', { villagerId: gesture.villagerId, at: gesture.at });
          break;
        case 'carry':
          this.commands.execute('villager.carry', { at: gesture.at });
          break;
        case 'drop':
          this.commands.execute('villager.drop', { at: gesture.at });
          break;
        case 'cancel-carry':
          this.commands.execute('villager.cancelCarry', {});
          break;
      }
    }
  }

  private click(point: ScreenPoint, button: PointerButton): void {
    const villagerId = this.hits.villagerAt(point);
    if (button === 'primary') {
      const count = this.clicks.register(villagerId, point, this.now());
      if (villagerId && count === 2) {
        this.commands.execute('villager.openChat', { villagerId });
      } else if (villagerId) {
        this.commands.execute('villager.primary', { villagerId });
      } else {
        this.commands.execute('ui.dismiss', {});
      }
    } else if (button === 'secondary' && villagerId) {
      this.commands.execute('villager.showMenu', { villagerId, at: point });
    } else if (button === 'secondary') {
      this.commands.execute('world.showMenu', { at: point });
    }
  }

  private updateHover(point: ScreenPoint): void {
    const villagerId = this.hits.villagerAt(point);
    if (villagerId !== this.hovered) {
      this.hovered = villagerId;
      if (villagerId) {
        this.commands.execute('villager.inspect', { villagerId });
      }
    }
  }
}
