import type { ScreenPoint } from '../input/pointer-source.js';
import type { Vec2 } from './villager-actor.js';

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 8;

/**
 * Maps world pixels to screen pixels with an integer zoom, so every art pixel is a whole
 * number of screen pixels and nearest-neighbour scaling stays crisp.
 */
export class Camera {
  private zoomLevel: number;
  /** Screen position of world (0, 0). Whole pixels, for the same crispness reason. */
  private offsetX = 0;
  private offsetY = 0;

  constructor(initialZoom = 3) {
    this.zoomLevel = clampZoom(initialZoom);
  }

  get zoom(): number {
    return this.zoomLevel;
  }

  get offset(): ScreenPoint {
    return { x: this.offsetX, y: this.offsetY };
  }

  worldToScreen(point: Vec2): ScreenPoint {
    return { x: point.x * this.zoomLevel + this.offsetX, y: point.y * this.zoomLevel + this.offsetY };
  }

  screenToWorld(point: ScreenPoint): Vec2 {
    return { x: (point.x - this.offsetX) / this.zoomLevel, y: (point.y - this.offsetY) / this.zoomLevel };
  }

  /** Puts a world point at the centre of a viewport of the given size. */
  centerOn(world: Vec2, viewportWidth: number, viewportHeight: number): void {
    this.offsetX = Math.round(viewportWidth / 2 - world.x * this.zoomLevel);
    this.offsetY = Math.round(viewportHeight / 2 - world.y * this.zoomLevel);
  }

  /** One zoom step, keeping the world point under `anchor` where it is on screen. */
  zoomAt(anchor: ScreenPoint, direction: 'in' | 'out'): void {
    const next = clampZoom(this.zoomLevel + (direction === 'in' ? 1 : -1));
    if (next === this.zoomLevel) {
      return;
    }
    const world = this.screenToWorld(anchor);
    this.zoomLevel = next;
    this.offsetX = Math.round(anchor.x - world.x * next);
    this.offsetY = Math.round(anchor.y - world.y * next);
  }

  panBy(dx: number, dy: number): void {
    this.offsetX = Math.round(this.offsetX + dx);
    this.offsetY = Math.round(this.offsetY + dy);
  }
}

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(zoom)));
}
