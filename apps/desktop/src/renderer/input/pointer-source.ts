import { TouchTracker } from './touch-tracker.js';
import { notchFactor, pinchFactor } from './zoom-factors.js';

/** A point in CSS pixels relative to the top-left of the game surface. */
export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

export type PointerButton = 'primary' | 'secondary' | 'middle';

export interface PointerListener {
  move?(point: ScreenPoint): void;
  down?(point: ScreenPoint, button: PointerButton): void;
  up?(point: ScreenPoint, button: PointerButton): void;
  /**
   * A zoom by a factor (above 1 zooms in): a fixed one per wheel notch, a proportional one for a
   * pinch. `direct` is true for fingers on the screen, which the map must follow without easing.
   */
  zoom?(point: ScreenPoint, factor: number, direct?: boolean): void;
  /** A finger was held still. Return true to take it, as a right-click; the press then ends. */
  hold?(point: ScreenPoint): boolean;
  /** The press became something else (a second finger) or was taken away: whatever it started is off. */
  cancel?(): void;
  leave?(): void;
}

/**
 * The game's only view of the pointer. In a window it comes from DOM events on the canvas; a
 * wallpaper host will feed it from OS-level mouse hooks instead. Game code must not read DOM
 * mouse events directly.
 */
export interface PointerSource {
  subscribe(listener: PointerListener): () => void;
  /** Last known position, or undefined when the pointer is outside the game surface. */
  position(): ScreenPoint | undefined;
  dispose(): void;
}

/** Trackpads send many small wheel deltas; this many pixels count as one zoom notch. */
const WHEEL_NOTCH = 50;

/** PointerSource over DOM pointer and wheel events on one element. Fingers and pens go through a TouchTracker. */
export class DomPointerSource implements PointerSource {
  private readonly listeners = new Set<PointerListener>();
  private last: ScreenPoint | undefined;
  private wheelAccumulator = 0;
  private readonly abort = new AbortController();
  private readonly touch = new TouchTracker(
    (send) => this.listeners.forEach(send),
    (ms, callback) => {
      const handle = setTimeout(callback, ms);
      return () => clearTimeout(handle);
    },
  );

  constructor(private readonly element: HTMLElement) {
    const options = { signal: this.abort.signal };
    element.addEventListener('pointermove', (event) => this.onMove(event), options);
    element.addEventListener('pointerdown', (event) => this.onDown(event), options);
    element.addEventListener('pointerup', (event) => this.onUp(event), options);
    element.addEventListener('pointerleave', (event) => this.onLeave(event), options);
    element.addEventListener('pointercancel', (event) => this.onLeave(event), options);
    // Not passive: the page itself must not scroll or zoom when the wheel zooms the village.
    element.addEventListener('wheel', (event) => this.onWheel(event), { signal: this.abort.signal, passive: false });
    // The game draws its own context menu.
    element.addEventListener('contextmenu', (event) => event.preventDefault(), options);
  }

  subscribe(listener: PointerListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  position(): ScreenPoint | undefined {
    return this.last;
  }

  dispose(): void {
    this.abort.abort();
    this.listeners.clear();
  }

  private toLocal(event: MouseEvent): ScreenPoint {
    const rect = this.element.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private onMove(event: PointerEvent): void {
    this.last = this.toLocal(event);
    const point = this.last;
    if (isTouch(event)) {
      this.touch.move(event.pointerId, point);
      return;
    }
    this.listeners.forEach((l) => l.move?.(point));
  }

  private onDown(event: PointerEvent): void {
    const button = toButton(event.button);
    if (!button) {
      return;
    }
    // Keep receiving moves while dragging, even outside the element.
    this.element.setPointerCapture(event.pointerId);
    this.last = this.toLocal(event);
    const point = this.last;
    if (isTouch(event)) {
      this.touch.down(event.pointerId, point);
      return;
    }
    this.listeners.forEach((l) => l.down?.(point, button));
  }

  private onUp(event: PointerEvent): void {
    const button = toButton(event.button);
    if (!button) {
      return;
    }
    if (this.element.hasPointerCapture(event.pointerId)) {
      this.element.releasePointerCapture(event.pointerId);
    }
    const point = this.toLocal(event);
    if (isTouch(event)) {
      this.touch.up(event.pointerId, point);
      return;
    }
    this.listeners.forEach((l) => l.up?.(point, button));
  }

  private onLeave(event: PointerEvent): void {
    this.last = undefined;
    if (isTouch(event)) {
      if (event.type === 'pointercancel') this.touch.cancel(event.pointerId);
      return;
    }
    this.listeners.forEach((l) => l.leave?.());
  }

  private onWheel(event: WheelEvent): void {
    event.preventDefault();
    if (event.ctrlKey) {
      // A trackpad pinch (or Ctrl and the wheel): follows the fingers, with no notches to wait for.
      const pinch = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY : event.deltaY * 16;
      this.wheelAccumulator = 0;
      const at = this.toLocal(event);
      this.listeners.forEach((l) => l.zoom?.(at, pinchFactor(pinch)));
      return;
    }
    // Line and page modes report tiny numbers; treat each as a full notch.
    const delta = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY : Math.sign(event.deltaY) * WHEEL_NOTCH;
    this.wheelAccumulator += delta;
    if (Math.abs(this.wheelAccumulator) < WHEEL_NOTCH) {
      return;
    }
    const factor = notchFactor(this.wheelAccumulator < 0 ? 'in' : 'out');
    this.wheelAccumulator = 0;
    const point = this.toLocal(event);
    this.listeners.forEach((l) => l.zoom?.(point, factor));
  }
}

function isTouch(event: PointerEvent): boolean {
  return event.pointerType === 'touch' || event.pointerType === 'pen';
}

function toButton(button: number): PointerButton | undefined {
  switch (button) {
    case 0:
      return 'primary';
    case 1:
      return 'middle';
    case 2:
      return 'secondary';
    default:
      return undefined;
  }
}
