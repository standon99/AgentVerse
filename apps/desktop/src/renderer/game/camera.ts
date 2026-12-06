import type { ScreenPoint } from '../input/pointer-source.js';
import type { Vec2, WorldBounds } from './world-geometry.js';

/** One art pixel per screen pixel at most zoomed out: with 32-pixel tiles that shows a good part of the map. */
export const MIN_ZOOM = 1;
/** Villagers are 64-pixel sprites, so beyond this they no longer fit a window comfortably. */
export const MAX_ZOOM = 5;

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

  /**
   * Pans the least amount that puts `world` at least `margin` pixels inside a viewport of the
   * given size (for example the part of the window not covered by a side panel).
   */
  panToShow(world: Vec2, viewportWidth: number, viewportHeight: number, margin: number): void {
    const screen = this.worldToScreen(world);
    const dx = shortfall(screen.x, margin, viewportWidth - margin);
    const dy = shortfall(screen.y, margin, viewportHeight - margin);
    if (dx !== 0 || dy !== 0) {
      this.panBy(dx, dy);
    }
  }

  /** The world rectangle currently on screen, for drawing ground that fills the window. */
  visibleWorld(viewportWidth: number, viewportHeight: number): WorldBounds {
    const topLeft = this.screenToWorld({ x: 0, y: 0 });
    const bottomRight = this.screenToWorld({ x: viewportWidth, y: viewportHeight });
    return { minX: topLeft.x, minY: topLeft.y, maxX: bottomRight.x, maxY: bottomRight.y };
  }

  /**
   * Stops panning and zooming from losing `area` (where the villagers roam). Per axis: when the
   * area fits on screen it must stay wholly on screen; when it is larger, the screen must stay
   * wholly over it. Call after every camera change and on resize.
   */
  keepInView(area: WorldBounds, viewportWidth: number, viewportHeight: number): void {
    this.offsetX = clampAxis(this.offsetX, area.minX * this.zoomLevel, area.maxX * this.zoomLevel, viewportWidth);
    this.offsetY = clampAxis(this.offsetY, area.minY * this.zoomLevel, area.maxY * this.zoomLevel, viewportHeight);
  }
}

/** How far `value` must move to lie within [low, high]; centred when the range is empty. */
function shortfall(value: number, low: number, high: number): number {
  if (high < low) {
    return (low + high) / 2 - value;
  }
  return value < low ? low - value : value > high ? high - value : 0;
}

/**
 * @param offset screen position of world 0 on this axis.
 * @param start where the area starts and ends, in zoomed world pixels (without the offset).
 */
function clampAxis(offset: number, start: number, end: number, viewport: number): number {
  const size = end - start;
  // Offsets that put the area's start at the left edge, and its end at the right edge.
  const startAtEdge = 0 - start;
  const endAtEdge = viewport - end;
  const [low, high] = size <= viewport ? [startAtEdge, endAtEdge] : [endAtEdge, startAtEdge];
  return Math.round(Math.min(high, Math.max(low, offset)));
}

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(zoom)));
}
