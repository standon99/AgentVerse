import type { VillagerId } from '@agentverse/protocol';
import type { CommandRegistry } from './command-registry.js';
import type { VillageCommands } from './commands.js';
import { ClickSequence } from './click-sequence.js';
import { PointerGesture, type EditorPress, type Gesture } from './pointer-gesture.js';
import type { PointerButton, PointerSource, ScreenPoint } from './pointer-source.js';

/** Finds the villager drawn under a screen point. Implemented by the app. */
export interface HitTester {
  villagerAt(point: ScreenPoint): VillagerId | undefined;
  /** The animal drawn under a screen point, when no villager is. */
  animalAt?(point: ScreenPoint): string | undefined;
  /** The villager whose subagent ghost is under a screen point. A click there counts as a click on that villager; a drag does not lift it. */
  ghostOwnerAt?(point: ScreenPoint): VillagerId | undefined;
  /**
   * With the map editor open: what a main-button press at the point starts (drawing a run, lifting
   * a feature), or nothing, when the press means what it always did.
   */
  editorPress?(point: ScreenPoint): EditorPress | undefined;
  /** Whether a click there belongs to the editor (placing, erasing, putting a chosen thing away) rather than to villagers and menus. */
  editorClick?(point: ScreenPoint, button: PointerButton): boolean;
  /** Whether a library building is drawn under a screen point: a click there opens the library. */
  libraryAt?(point: ScreenPoint): boolean;
}

/** Keyboard keys the game cares about, independent of where they come from. */
export interface KeySource {
  onKey(listener: (key: string) => void): () => void;
}

export class DomKeySource implements KeySource {
  constructor(private readonly target: Document) {}

  onKey(listener: (key: string) => void): () => void {
    const handler = (event: KeyboardEvent): void => {
      // Undo: Ctrl+Z (Cmd+Z on a Mac), but not in a text field, which has an undo of its own.
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'z' && !isEditable(event.target)) {
        event.preventDefault();
        listener('Mod+z');
        return;
      }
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

export function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

/**
 * Standalone-window input bindings:
 * - left-click a villager: `villager.primary`; left-click empty ground: `ui.dismiss`
 * - left-click the library building: `library.toggle`
 * - double-click a villager: `villager.openChat`. The first click is not delayed to wait for a
 *   possible second one: it runs `villager.primary` at once (opening the bubble), and the second
 *   click opens the chat window, which replaces the bubble.
 * - left-drag on empty ground: `camera.pan`
 * - left-drag an animal: `animal.pickUp`, then the same carry and drop; a plain click on one does nothing and a
 *   right-click is `animal.showMenu`
 * - left-drag a villager: `villager.pickUp`, then `villager.carry` while moving and
 *   `villager.drop` on release; Escape while carrying: `villager.cancelCarry`
 * - right-click a villager: `villager.showMenu`; right-click the ground: `world.showMenu`
 * - hovering onto a villager: `villager.inspect`
 * - a finger held still is a right-click; two fingers drag the map from anywhere and zoom it
 * - wheel: `camera.zoom` by a fixed factor per notch around the pointer, by the delta for a trackpad pinch
 * - + / = and -: `camera.zoomStep` to the next and previous whole level; 0: `camera.zoomReset`
 * - M: `audio.toggle` (sound on or off)
 * - Escape: `ui.dismiss`; T: `director.toggle` (the town hall); B: `editor.toggle` (the map editor);
 *   Ctrl+Z (Cmd+Z): `editor.undo`
 * - the middle button drags the map from anywhere
 * - with the map editor open: a click places or erases (`editor.click`); a press where a run or area
 *   is drawn is `editor.drawStart`, then `editor.drawMove` and `editor.drawEnd`; a drag on a feature is
 *   `editor.grab`, then `editor.grabMove` and `editor.grabDrop`; right-click or Escape puts the
 *   chosen thing away (`editor.escape`)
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
        zoom: (point, factor, direct) => {
          this.touch();
          this.commands.execute('camera.zoom', { at: point, factor, ...(direct ? { direct } : {}) });
        },
        hold: (point) => {
          // While something is carried, drawn or lifted, holding still is part of that.
          if (this.gesture.cancellable) return false;
          this.touch();
          this.gesture.abandon();
          this.click(point, 'secondary');
          return true;
        },
        cancel: () => this.run(this.gesture.abandon()),
        leave: () => {
          this.hovered = undefined;
        },
      }),
      this.keys.onKey((key) => {
        if (key === 'Escape') {
          if (this.gesture.cancellable) {
            this.run(this.gesture.cancel());
          } else if (!this.commands.execute('editor.escape', {})) {
            this.commands.execute('ui.dismiss', {});
          }
        } else if (key === 't' || key === 'T') {
          this.commands.execute('director.toggle', {});
        } else if (key === 'b' || key === 'B') {
          this.commands.execute('editor.toggle', {});
        } else if (key === '+' || key === '=') {
          this.touch();
          this.commands.execute('camera.zoomStep', { direction: 'in' });
        } else if (key === '-' || key === '_') {
          this.touch();
          this.commands.execute('camera.zoomStep', { direction: 'out' });
        } else if (key === '0') {
          this.touch();
          this.commands.execute('camera.zoomReset', {});
        } else if (key === 'm' || key === 'M') {
          this.commands.execute('audio.toggle', {});
        } else if (key === 'Mod+z') {
          this.commands.execute('editor.undo', {});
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
    const editor = button === 'primary' ? this.hits.editorPress?.(point) : undefined;
    const pressable = button === 'primary' && editor !== 'draw';
    const villagerId = pressable ? this.hits.villagerAt(point) : undefined;
    const animalId = pressable && villagerId === undefined ? this.hits.animalAt?.(point) : undefined;
    this.run(this.gesture.down(point, button, villagerId, editor, animalId));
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
        case 'pick-animal':
          this.clicks.reset();
          this.commands.execute('animal.pickUp', { animalId: gesture.animalId, at: gesture.at });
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
        case 'draw-start':
          this.clicks.reset();
          this.commands.execute('editor.drawStart', { at: gesture.at });
          break;
        case 'draw-move':
          this.commands.execute('editor.drawMove', { at: gesture.at });
          break;
        case 'draw-end':
          this.commands.execute('editor.drawEnd', { at: gesture.at });
          break;
        case 'cancel-draw':
          this.commands.execute('editor.cancelDraw', {});
          break;
        case 'grab':
          this.clicks.reset();
          this.commands.execute('editor.grab', { at: gesture.at });
          break;
        case 'grab-move':
          this.commands.execute('editor.grabMove', { at: gesture.at });
          break;
        case 'grab-drop':
          this.commands.execute('editor.grabDrop', { at: gesture.at });
          break;
        case 'cancel-grab':
          this.commands.execute('editor.cancelGrab', {});
          break;
      }
    }
  }

  private click(point: ScreenPoint, button: PointerButton): void {
    if (this.hits.editorClick?.(point, button)) {
      this.clicks.reset();
      if (button === 'primary') this.commands.execute('editor.click', { at: point });
      else this.commands.execute('editor.dropEntry', {});
      return;
    }
    const villagerId = this.hits.villagerAt(point) ?? this.hits.ghostOwnerAt?.(point);
    const animalId = villagerId === undefined ? this.hits.animalAt?.(point) : undefined;
    // A plain click on an animal does nothing; a right-click offers to tend it.
    if (animalId !== undefined) {
      this.clicks.reset();
      if (button === 'secondary') this.commands.execute('animal.showMenu', { animalId, at: point });
      return;
    }
    if (button === 'primary') {
      const count = this.clicks.register(villagerId, point, this.now());
      if (villagerId && count === 2) {
        this.commands.execute('villager.openChat', { villagerId });
      } else if (villagerId) {
        this.commands.execute('villager.primary', { villagerId });
      } else if (this.hits.libraryAt?.(point) === true) {
        this.commands.execute('library.toggle', {});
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
