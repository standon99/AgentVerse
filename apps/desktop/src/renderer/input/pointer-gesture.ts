import type { VillagerId } from '@agent-village/protocol';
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
  /** The picked-up villager follows the pointer. */
  | { readonly kind: 'carry'; readonly at: ScreenPoint }
  /** Released while carrying: put it down here. */
  | { readonly kind: 'drop'; readonly at: ScreenPoint }
  /** Carrying was called off (Escape, or the pointer was lost): put it back. */
  | { readonly kind: 'cancel-carry' };

interface Press {
  readonly button: PointerButton;
  readonly start: ScreenPoint;
  /** The villager under the press, if any; pressing on one never pans. */
  readonly villagerId: VillagerId | undefined;
  last: ScreenPoint;
  mode: 'pending' | 'pan' | 'carry' | 'cancelled';
}

/**
 * Tells clicks, pans and pick-ups apart. Pure: fed presses, moves and releases with what was
 * under the press, it returns the gestures they make, so the rules are tested without a screen.
 *
 * - A press and release within the slop is a click, wherever it was.
 * - With the main button, moving beyond the slop from empty ground pans the camera; from a
 *   villager it picks the villager up, which then follows until release (drop) or Escape (cancel).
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

  down(at: ScreenPoint, button: PointerButton, villagerId: VillagerId | undefined): Gesture[] {
    // A second button pressed mid-drag ends nothing and starts nothing.
    if (this.press) return [];
    this.press = { button, start: at, villagerId, last: at, mode: 'pending' };
    return [];
  }

  move(at: ScreenPoint): Gesture[] {
    const press = this.press;
    if (!press) return [];
    const out: Gesture[] = [];
    if (press.mode === 'pending' && press.button === 'primary' && distance(at, press.start) > CLICK_SLOP) {
      if (press.villagerId !== undefined) {
        press.mode = 'carry';
        out.push({ kind: 'pick', villagerId: press.villagerId, at: press.start });
      } else {
        press.mode = 'pan';
      }
    }
    if (press.mode === 'pan') {
      out.push({ kind: 'pan', dx: at.x - press.last.x, dy: at.y - press.last.y });
    } else if (press.mode === 'carry') {
      out.push({ kind: 'carry', at });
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
      case 'pending':
        return distance(at, press.start) > CLICK_SLOP ? [] : [{ kind: 'click', button, at }];
      case 'pan':
        return [{ kind: 'pan-end' }];
      case 'cancelled':
        return [];
    }
  }

  /** Escape: calls off a carry. The rest of the press then does nothing. */
  cancel(): Gesture[] {
    const press = this.press;
    if (press?.mode !== 'carry') return [];
    press.mode = 'cancelled';
    return [{ kind: 'cancel-carry' }];
  }
}

function distance(a: ScreenPoint, b: ScreenPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
