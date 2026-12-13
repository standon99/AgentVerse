import type { ScreenPoint } from '../input/pointer-source.js';
import type { Vec2, WorldBounds } from './world-geometry.js';

/** The coverage floor published for the scene's synchronous render-texture sizing. */
export let MIN_ZOOM = 1;
/** Villagers are 64-pixel sprites, so beyond this they no longer fit a window comfortably. */
export const MAX_ZOOM = 5;
/** A zoom gesture that ends this close (as a fraction) to a whole level settles onto it. */
export const MAGNET = 0.04;
/** A zoom gesture is over when no zoom input has come for this long. */
export const SETTLE_AFTER_MS = 160;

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
  readonly fromScreen?: ScreenPoint;
  readonly startMs: number;
}

/**
 * Maps world pixels to screen pixels with a continuous zoom (the scene keeps the pixels crisp at
 * fractions). Zooming eases toward a goal over a short moment, always keeping the world point under
 * the cursor still; a gesture that ends close to a whole level settles onto it. Panning is 1:1
 * with the pointer; a fast release carries on a little and slows down.
 */
export class Camera {
  private zoomLevel: number;
  private minimum = 0;
  private bounds: { area: WorldBounds; width: number; height: number } | undefined;
  /** The zoom being eased to (equal to `zoomLevel` when not gliding). */
  private goalZoom: number;
  private glide: Glide | undefined;
  /** When a zoom gesture counts as over and may settle onto a whole level; undefined when none is pending. */
  private settleAt: number | undefined;
  private settleAnchor: ScreenPoint = { x: 0, y: 0 };
  private settleSmooth = true;
  /** Screen position of world (0, 0). Whole pixels except at fractional map edges. */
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
    this.zoomLevel = this.clampZoom(initialZoom);
    this.goalZoom = this.zoomLevel;
  }

  /** Whether a glide or fling is still moving the view, so the loop should keep running at full rate. */
  get animating(): boolean {
    return this.glide !== undefined || this.settleAt !== undefined || this.flingVx !== 0 || this.flingVy !== 0;
  }

  /** Whether a point is gliding into the centre of the view. */
  get centring(): boolean {
    return this.glide?.fromScreen !== undefined;
  }

  /** The zoom the camera is heading for (the current one when still). */
  get targetZoom(): number {
    return this.goalZoom;
  }

  get zoom(): number {
    return this.zoomLevel;
  }

  /** Screen position of world (0, 0), without making an object (used every frame). */
  get originX(): number {
    return this.offsetX;
  }

  get originY(): number {
    return this.offsetY;
  }

  get offset(): ScreenPoint {
    return { x: this.offsetX, y: this.offsetY };
  }

  /** Publish this camera's floor just before the scene sizes its render texture. */
  prepareRender(): void {
    MIN_ZOOM = this.minimum || this.zoomLevel;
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
    this.clampPosition();
  }

  /** Glides a point to the centre of the available viewport at the current zoom. */
  glideToCentre(world: Vec2, width: number, height: number, nowMs: number, smooth: boolean): void {
    if (!smooth) {
      this.centerOn(world, width, height);
      return;
    }
    this.stopFling();
    this.settleAt = undefined;
    this.goalZoom = this.zoomLevel;
    this.glide = {
      worldX: world.x, worldY: world.y, screenX: width / 2, screenY: height / 2,
      fromScreen: this.worldToScreen(world), fromZoom: this.zoomLevel, startMs: nowMs,
    };
  }

  /** Cancels a centre glide when the user starts to pan. */
  cancelCentreGlide(): void {
    if (this.glide?.fromScreen) this.glide = undefined;
  }

  /**
   * Multiplies the zoom by `factor` (a wheel notch, a pinch), keeping the world point under `anchor`
   * where it is on screen. `smooth` eases there over a moment; factors that arrive during the ease
   * multiply the goal, so a quick run of notches glides through to the end. Not smooth jumps, which
   * is what fingers on a screen need; `settleSmooth` then still eases onto a whole level at the end.
   */
  zoomBy(anchor: ScreenPoint, factor: number, nowMs: number, smooth: boolean, settleSmooth = smooth): void {
    this.zoomTo(anchor, this.goalZoom * factor, nowMs, smooth, true);
    this.settleSmooth = settleSmooth;
  }

  /** Goes to an exact zoom (the keys' whole levels), around `anchor`, with no magnetism after it. */
  zoomToLevel(anchor: ScreenPoint, level: number, nowMs: number, smooth: boolean): void {
    this.zoomTo(anchor, level, nowMs, smooth, false);
  }

  private zoomTo(anchor: ScreenPoint, goal: number, nowMs: number, smooth: boolean, gesture: boolean): void {
    const next = this.clampZoom(goal);
    this.settleAt = gesture ? nowMs + SETTLE_AFTER_MS : undefined;
    this.settleAnchor = anchor;
    this.settleSmooth = smooth;
    if (next === this.goalZoom) {
      return;
    }
    this.goalZoom = next;
    this.stopFling();
    const world = this.screenToWorld(anchor);
    if (!smooth) {
      this.glide = undefined;
      this.zoomLevel = next;
      this.offsetX = Math.round(anchor.x - world.x * next);
      this.offsetY = Math.round(anchor.y - world.y * next);
      this.clampPosition();
      return;
    }
    this.glide = { worldX: world.x, worldY: world.y, screenX: anchor.x, screenY: anchor.y, fromZoom: this.zoomLevel, startMs: nowMs };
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
      // An outward release at an edge has nowhere to fling.
      if (this.bounds) {
        const { area, width, height } = this.bounds;
        if (clampAxis(this.offsetX + this.flingVx, area.minX * this.zoomLevel, area.maxX * this.zoomLevel, width) === this.offsetX) this.flingVx = 0;
        if (clampAxis(this.offsetY + this.flingVy, area.minY * this.zoomLevel, area.maxY * this.zoomLevel, height) === this.offsetY) this.flingVy = 0;
      }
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
      const x = glide.fromScreen ? glide.fromScreen.x + (glide.screenX - glide.fromScreen.x) * eased : glide.screenX;
      const y = glide.fromScreen ? glide.fromScreen.y + (glide.screenY - glide.fromScreen.y) * eased : glide.screenY;
      this.offsetX = Math.round(x - glide.worldX * zoom);
      this.offsetY = Math.round(y - glide.worldY * zoom);
      this.clampPosition();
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
    if (this.settleAt !== undefined && !this.glide && nowMs >= this.settleAt) {
      this.settleAt = undefined;
      const level = magnetLevel(this.goalZoom);
      if (level >= this.minimum && level !== this.goalZoom) this.zoomTo(this.settleAnchor, level, nowMs, this.settleSmooth, false);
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
    const x = this.offsetX, y = this.offsetY;
    if (dx !== 0) this.offsetX = Math.round(x + dx);
    if (dy !== 0) this.offsetY = Math.round(y + dy);
    this.clampPosition();
    if (this.glide && !this.glide.fromScreen) {
      // Carry only the pan the map had room for into the rest of the glide.
      this.glide.screenX += this.offsetX - x;
      this.glide.screenY += this.offsetY - y;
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

  /** Updates the map and full viewport bounds, preserving the old centre on resize. */
  keepInView(area: WorldBounds, width: number, height: number): void {
    if (width <= 0 || height <= 0 || area.maxX <= area.minX || area.maxY <= area.minY) return;
    const previous = this.bounds;
    if (previous && previous.width === width && previous.height === height &&
      previous.area.minX === area.minX && previous.area.minY === area.minY &&
      previous.area.maxX === area.maxX && previous.area.maxY === area.maxY) return;

    const oldCentre = this.screenToWorld({ x: (previous?.width ?? width) / 2, y: (previous?.height ?? height) / 2 });
    this.bounds = { area, width, height };
    this.minimum = minimumZoom(width, height, area.maxX - area.minX, area.maxY - area.minY);
    this.zoomLevel = this.clampZoom(this.zoomLevel);
    this.goalZoom = this.zoomLevel;
    this.glide = undefined;
    this.settleAt = undefined;
    this.centerOn(oldCentre, width, height);
  }

  private clampPosition(): void {
    if (!this.bounds) return;
    const { area, width, height } = this.bounds;
    const x = clampAxis(this.offsetX, area.minX * this.zoomLevel, area.maxX * this.zoomLevel, width);
    const y = clampAxis(this.offsetY, area.minY * this.zoomLevel, area.maxY * this.zoomLevel, height);
    if (x !== this.offsetX) this.flingVx = 0;
    if (y !== this.offsetY) this.flingVy = 0;
    this.offsetX = x;
    this.offsetY = y;
  }

  private clampZoom(zoom: number): number {
    return Math.max(this.minimum || Number.EPSILON, Math.min(MAX_ZOOM, zoom));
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
  // Keep exact fractional edges where rounding would expose a strip outside the map.
  return Math.min(0 - start, Math.max(viewport - end, offset));
}

/** The smallest zoom at which both axes of the map cover the viewport. */
export function minimumZoom(width: number, height: number, mapWidth: number, mapHeight: number): number {
  return Math.max(width / mapWidth, height / mapHeight);
}

/** The whole level (1 to 5) a zoom is within `MAGNET` of, or the zoom itself when it is not near one. */
export function magnetLevel(zoom: number): number {
  const level = Math.round(zoom);
  return level >= 1 && level <= MAX_ZOOM && Math.abs(zoom - level) <= level * MAGNET ? level : zoom;
}

/** The whole level after (`in`) or before (`out`) a zoom, within the limits: what the + and - keys go to. */
export function steppedLevel(zoom: number, direction: 'in' | 'out'): number {
  const eps = 1e-6;
  return Math.min(MAX_ZOOM, direction === 'in' ? Math.floor(zoom + eps) + 1 : Math.ceil(zoom - eps) - 1);
}
