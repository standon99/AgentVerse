import type { ScreenPoint } from '../input/pointer-source.js';
import type { Vec2, WorldBounds } from './world-geometry.js';

/** One art pixel per screen pixel at most zoomed out: with 32-pixel tiles that shows a good part of the map. */
export const MIN_ZOOM = 1;
/** Villagers are 64-pixel sprites, so beyond this they no longer fit a window comfortably. */
export const MAX_ZOOM = 5;

/** A zoom step glides for this long. */
export const ZOOM_GLIDE_MS = 160;
/** A released pan keeps going this long (time constant of the slowing), in milliseconds. */
const FLING_TAU_MS = 160;
/** Below this speed (screen pixels per millisecond) a fling is over. */
const FLING_STOP = 0.03;
/** A fling needs a release at least this fast; slower is a deliberate placement. */
const FLING_MIN = 0.25;
/** A pause longer than this between the last drag movement and the release means the user stopped. */
const FLING_STALE_MS = 80;
/** Longest step the fling integrates, so a hidden window does not throw the map away. */
const FLING_MAX_STEP_MS = 50;

interface Glide {
  /** The world point that stays under `screen` throughout. */
  readonly worldX: number;
  readonly worldY: number;
  screenX: number;
  screenY: number;
  readonly fromZoom: number;
  readonly startMs: number;
}

/**
 * Maps world pixels to screen pixels with an integer zoom, so every art pixel is a whole
 * number of screen pixels and nearest-neighbour scaling stays crisp. Zooming can glide: for a
 * moment the zoom is between two whole numbers, then it lands exactly on the goal, on whole
 * pixels. Panning is 1:1 with the pointer; a fast release carries on a little and slows down.
 */
export class Camera {
  private zoomLevel: number;
  /** The whole-number zoom being glided to (equal to `zoomLevel` when not gliding). */
  private goalZoom: number;
  private glide: Glide | undefined;
  /** Screen position of world (0, 0). Whole pixels, for the same crispness reason. */
  private offsetX = 0;
  private offsetY = 0;
  /** Pan speed from the last drag movements, screen pixels per millisecond. */
  private dragVx = 0;
  private dragVy = 0;
  private lastDragMs = Number.NEGATIVE_INFINITY;
  private flingVx = 0;
  private flingVy = 0;
  private flingMs = 0;
  /** Sub-pixel remainder of the fling, so slow motion still adds up. */
  private flingRestX = 0;
  private flingRestY = 0;

  constructor(initialZoom = 3) {
    this.zoomLevel = clampZoom(initialZoom);
    this.goalZoom = this.zoomLevel;
  }

  /** Whether a glide or fling is still moving the view, so the loop should keep running at full rate. */
  get animating(): boolean {
    return this.glide !== undefined || this.flingVx !== 0 || this.flingVy !== 0;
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
    this.finish();
    this.offsetX = Math.round(viewportWidth / 2 - world.x * this.zoomLevel);
    this.offsetY = Math.round(viewportHeight / 2 - world.y * this.zoomLevel);
  }

  /** One zoom step, keeping the world point under `anchor` where it is on screen. */
  zoomAt(anchor: ScreenPoint, direction: 'in' | 'out'): void {
    this.finish();
    const next = clampZoom(this.zoomLevel + (direction === 'in' ? 1 : -1));
    if (next === this.zoomLevel) {
      return;
    }
    const world = this.screenToWorld(anchor);
    this.zoomLevel = next;
    this.goalZoom = next;
    this.offsetX = Math.round(anchor.x - world.x * next);
    this.offsetY = Math.round(anchor.y - world.y * next);
  }

  /**
   * One zoom step like `zoomAt`, but arriving over a short moment as `advance` is called. Steps
   * asked for while one is under way add to it (the goal moves a whole level on), so a quick
   * run of wheel notches glides through to the final level.
   */
  glideZoomAt(anchor: ScreenPoint, direction: 'in' | 'out', nowMs: number): void {
    const next = clampZoom(this.goalZoom + (direction === 'in' ? 1 : -1));
    if (next === this.goalZoom) {
      return;
    }
    this.goalZoom = next;
    const world = this.screenToWorld(anchor);
    this.glide = { worldX: world.x, worldY: world.y, screenX: anchor.x, screenY: anchor.y, fromZoom: this.zoomLevel, startMs: nowMs };
    this.stopFling();
  }

  /** Pans by a pointer movement and remembers how fast it was going, for a fling on release. */
  drag(dx: number, dy: number, nowMs: number): void {
    this.panBy(dx, dy);
    const dt = nowMs - this.lastDragMs;
    // Blend with the previous speed so one odd movement does not decide the fling.
    if (dt > 0 && dt < 100) {
      this.dragVx = this.dragVx * 0.5 + (dx / dt) * 0.5;
      this.dragVy = this.dragVy * 0.5 + (dy / dt) * 0.5;
    } else {
      this.dragVx = dx / 16;
      this.dragVy = dy / 16;
    }
    this.lastDragMs = nowMs;
  }

  /** The pan was let go: carry on a little if it was moving briskly. `smooth` false never carries on. */
  release(nowMs: number, smooth: boolean): void {
    const fresh = nowMs - this.lastDragMs <= FLING_STALE_MS;
    const speed = Math.hypot(this.dragVx, this.dragVy);
    if (smooth && fresh && speed >= FLING_MIN) {
      this.flingVx = this.dragVx;
      this.flingVy = this.dragVy;
      this.flingMs = nowMs;
      this.flingRestX = 0;
      this.flingRestY = 0;
    }
    this.dragVx = 0;
    this.dragVy = 0;
    this.lastDragMs = Number.NEGATIVE_INFINITY;
  }

  /** Moves any glide or fling on to `nowMs`. Returns whether the view is still animating. */
  advance(nowMs: number): boolean {
    const glide = this.glide;
    if (glide) {
      const t = Math.max(0, Math.min(1, (nowMs - glide.startMs) / ZOOM_GLIDE_MS));
      // Ease out: quick at first, settling onto the goal.
      const eased = 1 - (1 - t) * (1 - t) * (1 - t);
      const zoom = t >= 1 ? this.goalZoom : glide.fromZoom + (this.goalZoom - glide.fromZoom) * eased;
      this.zoomLevel = zoom;
      this.offsetX = Math.round(glide.screenX - glide.worldX * zoom);
      this.offsetY = Math.round(glide.screenY - glide.worldY * zoom);
      if (t >= 1) this.glide = undefined;
    }
    if (this.flingVx !== 0 || this.flingVy !== 0) {
      const dt = Math.min(FLING_MAX_STEP_MS, Math.max(0, nowMs - this.flingMs));
      this.flingMs = nowMs;
      const slow = Math.exp(-dt / FLING_TAU_MS);
      // The distance covered while slowing from v to v * slow.
      const travel = FLING_TAU_MS * (1 - slow);
      this.flingRestX += this.flingVx * travel;
      this.flingRestY += this.flingVy * travel;
      const stepX = Math.trunc(this.flingRestX);
      const stepY = Math.trunc(this.flingRestY);
      this.flingRestX -= stepX;
      this.flingRestY -= stepY;
      this.panBy(stepX, stepY);
      this.flingVx *= slow;
      this.flingVy *= slow;
      if (Math.hypot(this.flingVx, this.flingVy) < FLING_STOP) this.stopFling();
    }
    return this.animating;
  }

  /** Jumps a glide to its goal and ends a fling. */
  private finish(): void {
    if (this.glide) {
      this.zoomLevel = this.goalZoom;
      this.glide = undefined;
    }
    this.stopFling();
  }

  /** Ends any fling (a new press on the map catches it). */
  halt(): void {
    this.stopFling();
  }

  private stopFling(): void {
    this.flingVx = 0;
    this.flingVy = 0;
  }

  panBy(dx: number, dy: number): void {
    this.offsetX = Math.round(this.offsetX + dx);
    this.offsetY = Math.round(this.offsetY + dy);
    if (this.glide) {
      // A pan during a zoom glide moves the point the glide keeps in place.
      this.glide.screenX += dx;
      this.glide.screenY += dy;
    }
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
    const x = clampAxis(this.offsetX, area.minX * this.zoomLevel, area.maxX * this.zoomLevel, viewportWidth);
    const y = clampAxis(this.offsetY, area.minY * this.zoomLevel, area.maxY * this.zoomLevel, viewportHeight);
    // Hitting the edge ends a fling in that direction: it never pushes against the bounds.
    if (x !== this.offsetX) this.flingVx = 0;
    if (y !== this.offsetY) this.flingVy = 0;
    if (this.glide) {
      this.glide.screenX += x - this.offsetX;
      this.glide.screenY += y - this.offsetY;
    }
    this.offsetX = x;
    this.offsetY = y;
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
