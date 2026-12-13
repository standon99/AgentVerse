import type { VillagerId } from '@agentverse/protocol';
import type { PointerButton, ScreenPoint } from './pointer-source.js';

/** Movement below this many pixels between press and release still counts as a click. */
export const CLICK_SLOP = 4;

/** What a stretch of pointer input means. The bindings turn these into commands. */
export type Gesture =
  /** Press and release without moving beyond the slop. */
  | { readonly kind: 'click'; readonly button: PointerButton; readonly at: ScreenPoint }
  /** Dragging empty ground with the main button: pan by this much. */
  | { readonly kind: 'pan'; readonly dx: number; readonly dy: number }
  /** The pan was released. */
  | { readonly kind: 'pan-end' }
  /** Dragging started on a villager: pick it up. */
  | { readonly kind: 'pick'; readonly villagerId: VillagerId; readonly at: ScreenPoint }
  /** Dragging started on an animal: pick it up. */
  | { readonly kind: 'pick-animal'; readonly animalId: string; readonly at: ScreenPoint }
  /** The picked-up villager or animal follows the pointer. */
  | { readonly kind: 'carry'; readonly at: ScreenPoint }
  /** Released while carrying: put it down here. */
  | { readonly kind: 'drop'; readonly at: ScreenPoint }
  /** Carrying was called off (Escape, or the pointer was lost): put it back. */
  | { readonly kind: 'cancel-carry' }
  /** Map editor: a press began drawing a run or area, from this point. */
  | { readonly kind: 'draw-start'; readonly at: ScreenPoint }
  | { readonly kind: 'draw-move'; readonly at: ScreenPoint }
  /** Released: place what was drawn. */
  | { readonly kind: 'draw-end'; readonly at: ScreenPoint }
  | { readonly kind: 'cancel-draw' }
  /** Map editor: dragging began on a feature (from the press point): lift it. */
  | { readonly kind: 'grab'; readonly at: ScreenPoint }
  | { readonly kind: 'grab-move'; readonly at: ScreenPoint }
  | { readonly kind: 'grab-drop'; readonly at: ScreenPoint }
  | { readonly kind: 'cancel-grab' };

/**
 * What a press means while the map editor is open, decided by whoever knows what is under it:
 * `draw` starts a run or area at once; `grab` lifts a feature once the pointer moves past the slop.
 */
export type EditorPress = 'draw' | 'grab';

interface Press {
  readonly button: PointerButton;
  readonly start: ScreenPoint;
  /** The villager under the press, if any; pressing on one never pans. */
  readonly villagerId: VillagerId | undefined;
  /** The animal under the press, if no villager is; pressing on one never pans either. */
  readonly animalId: string | undefined;
  readonly editor: EditorPress | undefined;
  last: ScreenPoint;
  mode: 'pending' | 'pan' | 'carry' | 'draw' | 'grab' | 'cancelled';
}

/**
 * Tells clicks, pans and pick-ups apart. Pure: fed presses, moves and releases with what was
 * under the press, it returns the gestures they make, so the rules are tested without a screen.
 *
 * - A press and release within the slop is a click, wherever it was.
 * - With the main button, moving beyond the slop from empty ground pans the camera; from a
 *   villager it picks the villager up, which then follows until release (drop) or Escape (cancel).
 * - The middle button pans too, from anywhere, so the map can be moved while something is being placed.
 * - With the map editor open, a press can instead start drawing (a run or area, from the press) or
 *   lifting a feature (once the pointer moves past the slop); Escape calls either off.
 * - Other buttons never drag.
 */
export class PointerGesture {
  private press: Press | undefined;

  get pressed(): boolean {
    return this.press !== undefined;
  }

  get carrying(): boolean {
    return this.press?.mode === 'carry';
  }

  /** Something is being carried, drawn or lifted, which Escape calls off. */
  get cancellable(): boolean {
    const mode = this.press?.mode;
    return mode === 'carry' || mode === 'draw' || mode === 'grab';
  }

  down(at: ScreenPoint, button: PointerButton, villagerId: VillagerId | undefined, editor?: EditorPress, animalId?: string): Gesture[] {
    if (this.press) {
      // Right-click during a freehand run or area cancels it; other mid-drag secondary presses do nothing.
      if (button === 'secondary' && this.press.mode === 'draw') {
        this.press.mode = 'cancelled';
        return [{ kind: 'cancel-draw' }];
      }
      return [];
    }
    const drawing = editor === 'draw' && button === 'primary';
    this.press = { button, start: at, villagerId, animalId, editor: button === 'primary' ? editor : undefined, last: at, mode: drawing ? 'draw' : 'pending' };
    return drawing ? [{ kind: 'draw-start', at }] : [];
  }

  move(at: ScreenPoint): Gesture[] {
    const press = this.press;
    if (!press) return [];
    const out: Gesture[] = [];
    if (press.mode === 'pending' && (press.button === 'primary' || press.button === 'middle') && distance(at, press.start) > CLICK_SLOP) {
      if (press.button === 'primary' && press.villagerId !== undefined) {
        press.mode = 'carry';
        out.push({ kind: 'pick', villagerId: press.villagerId, at: press.start });
      } else if (press.button === 'primary' && press.animalId !== undefined) {
        press.mode = 'carry';
        out.push({ kind: 'pick-animal', animalId: press.animalId, at: press.start });
      } else if (press.button === 'primary' && press.editor === 'grab') {
        press.mode = 'grab';
        out.push({ kind: 'grab', at: press.start });
      } else {
        press.mode = 'pan';
      }
    }
    if (press.mode === 'pan') {
      out.push({ kind: 'pan', dx: at.x - press.last.x, dy: at.y - press.last.y });
    } else if (press.mode === 'carry') {
      out.push({ kind: 'carry', at });
    } else if (press.mode === 'draw') {
      out.push({ kind: 'draw-move', at });
    } else if (press.mode === 'grab') {
      out.push({ kind: 'grab-move', at });
    }
    press.last = at;
    return out;
  }

  up(at: ScreenPoint, button: PointerButton): Gesture[] {
    const press = this.press;
    if (!press || press.button !== button) return [];
    this.press = undefined;
    switch (press.mode) {
      case 'carry':
        return [{ kind: 'drop', at }];
      case 'draw':
        return [{ kind: 'draw-end', at }];
      case 'grab':
        return [{ kind: 'grab-drop', at }];
      case 'pending':
        return distance(at, press.start) > CLICK_SLOP ? [] : [{ kind: 'click', button, at }];
      case 'pan':
        return [{ kind: 'pan-end' }];
      case 'cancelled':
        return [];
    }
  }

  /** Escape: calls off a carry, a drawing or a lift. The rest of the press then does nothing. */
  cancel(): Gesture[] {
    const press = this.press;
    if (press?.mode !== 'carry' && press?.mode !== 'draw' && press?.mode !== 'grab') return [];
    const gesture: Gesture = press.mode === 'carry' ? { kind: 'cancel-carry' } : press.mode === 'draw' ? { kind: 'cancel-draw' } : { kind: 'cancel-grab' };
    press.mode = 'cancelled';
    return [gesture];
  }

  /** The press is over without a release: calls off what it started and forgets it, so a new one can begin. */
  abandon(): Gesture[] {
    const gestures = this.cancel();
    this.press = undefined;
    return gestures;
  }
}

function distance(a: ScreenPoint, b: ScreenPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
