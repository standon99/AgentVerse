import type { PointerListener, ScreenPoint } from './pointer-source.js';

/** A finger is less steady than a mouse: it may wander this far, in CSS pixels, and still be a tap. */
export const TOUCH_SLOP = 10;
/** A finger held still for this long asks for the menu a right-click opens. */
export const HOLD_MS = 500;

/** Runs a callback later; returns a function that cancels it. */
export type Delay = (ms: number, callback: () => void) => () => void;

/**
 * Turns fingers into the pointer input the game knows, so every rule about clicks, pans and
 * carrying stays in one place:
 *
 * - one finger is the main button: a tap clicks, a drag pans, carries or draws;
 * - held still, it offers a `hold`, which the bindings may take as a right-click;
 * - two or more fingers call off what the first had started, then drag the map from anywhere (the
 *   middle button) by their middle, and zoom by how far apart they are. Lifting some of them goes
 *   on dragging with the rest.
 *
 * Pure: fed touches by id, with its delay injected, so it is tested without a screen.
 */
export class TouchTracker {
  private readonly touches = new Map<number, ScreenPoint>();
  private mode: 'none' | 'press' | 'map' | 'spent' = 'none';
  private start: ScreenPoint = { x: 0, y: 0 };
  private moved = false;
  private spread = 0;
  private cancelHold: (() => void) | undefined;

  constructor(
    private readonly emit: (send: (listener: PointerListener) => void) => void,
    private readonly delay: Delay,
  ) {}

  down(id: number, at: ScreenPoint): void {
    this.touches.set(id, at);
    if (this.mode === 'none') {
      this.mode = 'press';
      this.start = at;
      this.moved = false;
      this.emit((l) => l.down?.(at, 'primary'));
      this.cancelHold = this.delay(HOLD_MS, () => this.hold());
    } else if (this.mode === 'press') {
      this.stopHold();
      this.emit((l) => l.cancel?.());
      this.beginMap();
    } else if (this.mode === 'map') {
      this.endMap();
      this.beginMap();
    }
  }

  move(id: number, at: ScreenPoint): void {
    if (!this.touches.has(id)) return;
    this.touches.set(id, at);
    if (this.mode === 'press') {
      if (!this.moved && Math.hypot(at.x - this.start.x, at.y - this.start.y) <= TOUCH_SLOP) return;
      this.moved = true;
      this.stopHold();
      this.emit((l) => l.move?.(at));
    } else if (this.mode === 'map') {
      const middle = this.middle();
      const spread = this.spreadAround(middle);
      const factor = this.spread > 0 && spread > 0 ? spread / this.spread : 1;
      this.spread = spread;
      this.emit((l) => l.move?.(middle));
      if (factor !== 1) this.emit((l) => l.zoom?.(middle, factor, true));
    }
  }

  up(id: number, at: ScreenPoint): void {
    if (!this.touches.has(id)) return;
    if (this.mode === 'map') this.endMap();
    this.touches.delete(id);
    if (this.mode === 'press') {
      this.stopHold();
      // A tap that wandered a little still counts where it began.
      const released = this.moved ? at : this.start;
      this.emit((l) => l.up?.(released, 'primary'));
    } else if (this.mode === 'map' && this.touches.size > 0) {
      this.beginMap();
    }
    this.finish();
  }

  /** The system took the touch away (a system gesture, a call): nothing it was doing counts. */
  cancel(id: number): void {
    if (!this.touches.delete(id)) return;
    this.stopHold();
    this.emit((l) => l.cancel?.());
    this.mode = 'spent';
    this.finish();
  }

  private hold(): void {
    this.cancelHold = undefined;
    let taken = false;
    this.emit((l) => {
      if (l.hold?.(this.start)) taken = true;
    });
    if (taken) this.mode = 'spent';
  }

  private beginMap(): void {
    this.mode = 'map';
    const middle = this.middle();
    this.spread = this.spreadAround(middle);
    this.emit((l) => l.down?.(middle, 'middle'));
  }

  private endMap(): void {
    const middle = this.middle();
    this.emit((l) => l.up?.(middle, 'middle'));
  }

  private finish(): void {
    if (this.touches.size > 0) return;
    this.mode = 'none';
    // A lifted finger points at nothing, unlike a mouse that has stopped.
    this.emit((l) => l.leave?.());
  }

  private stopHold(): void {
    this.cancelHold?.();
    this.cancelHold = undefined;
  }

  private middle(): ScreenPoint {
    let x = 0;
    let y = 0;
    for (const touch of this.touches.values()) {
      x += touch.x;
      y += touch.y;
    }
    return { x: x / this.touches.size, y: y / this.touches.size };
  }

  /** Mean distance of the fingers from their middle. */
  private spreadAround(middle: ScreenPoint): number {
    let total = 0;
    for (const touch of this.touches.values()) total += Math.hypot(touch.x - middle.x, touch.y - middle.y);
    return total / this.touches.size;
  }
}
