import { describe, expect, it } from 'vitest';
import { Camera, MAGNET, MAX_ZOOM, MIN_ZOOM, SETTLE_AFTER_MS, ZOOM_GLIDE_MS, magnetLevel, steppedLevel } from './camera.js';

describe('Camera', () => {
  it('round-trips between world and screen', () => {
    const camera = new Camera(3);
    camera.centerOn({ x: 100, y: 50 }, 800, 600);
    expect(camera.worldToScreen({ x: 100, y: 50 })).toEqual({ x: 400, y: 300 });
    expect(camera.screenToWorld({ x: 400, y: 300 })).toEqual({ x: 100, y: 50 });
  });

  it('keeps the world point under the cursor still at fractional zooms', () => {
    const camera = new Camera(2);
    camera.centerOn({ x: 0, y: 0 }, 800, 600);
    const anchor = { x: 520, y: 130 };
    const before = camera.screenToWorld(anchor);
    // Each step lands on whole offset pixels, so the point may slip half a pixel per step, never more.
    for (const factor of [1.12, 1.12, 1 / 1.12, 1.07]) {
      camera.zoomBy(anchor, factor, 0, false);
      const after = camera.worldToScreen(before);
      expect(Math.abs(after.x - anchor.x)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(after.y - anchor.y)).toBeLessThanOrEqual(1.5);
    }
    expect(camera.zoom).toBeCloseTo(2 * 1.12 * 1.07, 6);
    expect(Number.isInteger(camera.offset.x)).toBe(true);
  });

  it('stays within the zoom limits', () => {
    const camera = new Camera(MAX_ZOOM);
    camera.zoomBy({ x: 0, y: 0 }, 1.12, 0, false);
    expect(camera.zoom).toBe(MAX_ZOOM);
    const low = new Camera(MIN_ZOOM);
    low.zoomBy({ x: 0, y: 0 }, 1 / 1.12, 0, false);
    expect(low.zoom).toBe(MIN_ZOOM);
    expect(MIN_ZOOM).toBe(0.75);
  });

  it('magnetises only near a whole level', () => {
    expect(magnetLevel(2.07)).toBe(2);
    expect(magnetLevel(1.97)).toBe(2);
    expect(magnetLevel(2 * (1 + MAGNET) + 0.001)).toBeCloseTo(2.08 + 0.001, 6);
    expect(magnetLevel(2.2)).toBe(2.2);
    expect(magnetLevel(0.8)).toBe(0.8);
    expect(magnetLevel(5)).toBe(5);
  });

  it('steps to the next and previous whole level', () => {
    expect(steppedLevel(2, 'in')).toBe(3);
    expect(steppedLevel(2, 'out')).toBe(1);
    expect(steppedLevel(2.3, 'in')).toBe(3);
    expect(steppedLevel(2.3, 'out')).toBe(2);
    expect(steppedLevel(1, 'out')).toBe(MIN_ZOOM);
    expect(steppedLevel(MIN_ZOOM, 'in')).toBe(1);
    expect(steppedLevel(MAX_ZOOM, 'in')).toBe(MAX_ZOOM);
  });

  it('centres an area smaller than the view', () => {
    const area = { minX: 0, minY: 0, maxX: 100, maxY: 50 };
    const camera = new Camera(2);
    camera.panBy(-1000, 1000);
    camera.keepInView(area, 800, 600);
    expect(camera.worldToScreen({ x: 50, y: 25 })).toEqual({ x: 400, y: 300 });
    // At the far zoom-out a map smaller than a big window sits in the middle of it.
    const far = new Camera(MIN_ZOOM);
    far.keepInView({ minX: 0, minY: 0, maxX: 1600, maxY: 1600 }, 2000, 1500);
    expect(far.worldToScreen({ x: 800, y: 800 })).toEqual({ x: 1000, y: 750 });
  });

  it('never lets the map leave the view while zooming out', () => {
    const area = { minX: 0, minY: 0, maxX: 4096, maxY: 4096 };
    const camera = new Camera(5);
    camera.centerOn({ x: 100, y: 100 }, 1200, 800);
    for (let i = 0; i < 30; i++) {
      camera.zoomBy({ x: 300, y: 200 }, 1 / 1.12, 0, false);
      camera.keepInView(area, 1200, 800);
      const topLeft = camera.worldToScreen({ x: 0, y: 0 });
      const bottomRight = camera.worldToScreen({ x: 4096, y: 4096 });
      expect(topLeft.x).toBeLessThanOrEqual(0);
      expect(topLeft.y).toBeLessThanOrEqual(0);
      expect(bottomRight.x).toBeGreaterThanOrEqual(1200);
      expect(bottomRight.y).toBeGreaterThanOrEqual(800);
    }
  });

  it('keeps the screen wholly over an area larger than it', () => {
    const area = { minX: 0, minY: 0, maxX: 384, maxY: 256 };
    const camera = new Camera(8);
    camera.panBy(500, 500);
    camera.keepInView(area, 800, 600);
    expect(camera.offset).toEqual({ x: 0, y: 0 });
    camera.panBy(-10_000, -10_000);
    camera.keepInView(area, 800, 600);
    expect(camera.worldToScreen({ x: 384, y: 256 })).toEqual({ x: 800, y: 600 });
  });

  it('reports the visible world rectangle', () => {
    const camera = new Camera(2);
    camera.panBy(100, 50);
    expect(camera.visibleWorld(800, 600)).toEqual({ minX: -50, minY: -25, maxX: 350, maxY: 275 });
  });

  it('pans just enough to bring a point into a narrowed view, and not at all when it is visible', () => {
    const camera = new Camera(2);
    // World x 400 is at screen 800: under a panel that leaves only 560 px.
    camera.panToShow({ x: 400, y: 100 }, 560, 600, 40);
    expect(camera.worldToScreen({ x: 400, y: 100 }).x).toBe(520);
    const before = camera.offset;
    camera.panToShow({ x: 350, y: 100 }, 560, 600, 40);
    expect(camera.offset).toEqual(before);
  });

  it('pans in whole pixels', () => {
    const camera = new Camera(2);
    camera.panBy(10.4, -3.6);
    expect(camera.offset).toEqual({ x: 10, y: -4 });
  });
});

describe('Camera glide and fling', () => {
  it('eases to the goal around the cursor and then rests', () => {
    const camera = new Camera(2);
    camera.centerOn({ x: 0, y: 0 }, 800, 600);
    const anchor = { x: 520, y: 130 };
    const world = camera.screenToWorld(anchor);
    camera.zoomBy(anchor, 1.12, 1000, true);
    camera.advance(1000 + ZOOM_GLIDE_MS / 2);
    expect(camera.zoom).toBeGreaterThan(2);
    expect(camera.zoom).toBeLessThan(2.24);
    const mid = camera.worldToScreen(world);
    expect(Math.abs(mid.x - anchor.x)).toBeLessThanOrEqual(0.5);
    camera.advance(1000 + ZOOM_GLIDE_MS);
    expect(camera.zoom).toBeCloseTo(2.24, 9);
    camera.advance(1000 + ZOOM_GLIDE_MS + SETTLE_AFTER_MS);
    expect(camera.animating).toBe(false);
    expect(camera.zoom).toBeCloseTo(2.24, 9);
    const after = camera.worldToScreen(world);
    expect(Math.abs(after.x - anchor.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(after.y - anchor.y)).toBeLessThanOrEqual(0.5);
  });

  it('multiplies notches that arrive during an ease and respects the limits', () => {
    const camera = new Camera(2);
    camera.zoomBy({ x: 0, y: 0 }, 1.12, 0, true);
    camera.zoomBy({ x: 0, y: 0 }, 1.12, 20, true);
    expect(camera.targetZoom).toBeCloseTo(2 * 1.12 * 1.12, 9);
    camera.advance(20 + ZOOM_GLIDE_MS);
    expect(camera.zoom).toBeCloseTo(2 * 1.12 * 1.12, 9);
    for (let i = 0; i < 20; i++) camera.zoomBy({ x: 0, y: 0 }, 1.12, 500, true);
    camera.advance(5000);
    expect(camera.zoom).toBe(MAX_ZOOM);
  });

  it('settles onto a whole level when a gesture ends near one, and otherwise stays put', () => {
    const near = new Camera(2);
    near.centerOn({ x: 0, y: 0 }, 800, 600);
    const anchor = { x: 300, y: 200 };
    const world = near.screenToWorld(anchor);
    near.zoomBy(anchor, 1.03, 0, true);
    near.advance(ZOOM_GLIDE_MS);
    expect(near.zoom).toBeCloseTo(2.06, 9);
    near.advance(SETTLE_AFTER_MS);
    near.advance(SETTLE_AFTER_MS + ZOOM_GLIDE_MS + 1);
    near.advance(SETTLE_AFTER_MS + 2 * ZOOM_GLIDE_MS + 2);
    expect(near.zoom).toBe(2);
    const back = near.worldToScreen(world);
    expect(Math.abs(back.x - anchor.x)).toBeLessThanOrEqual(0.5);
    const far = new Camera(2);
    far.zoomBy(anchor, 1.12, 0, true);
    far.advance(ZOOM_GLIDE_MS);
    far.advance(10_000);
    expect(far.zoom).toBeCloseTo(2.24, 9);
    const jump = new Camera(2);
    jump.zoomBy(anchor, 1.03, 0, false);
    jump.advance(SETTLE_AFTER_MS);
    expect(jump.zoom).toBe(2);
  });

  it('keeps a pan during an ease', () => {
    const camera = new Camera(2);
    camera.zoomBy({ x: 100, y: 100 }, 1.12, 0, true);
    camera.advance(40);
    camera.panBy(30, 0);
    camera.advance(ZOOM_GLIDE_MS);
    const plain = new Camera(2);
    plain.zoomBy({ x: 100, y: 100 }, 1.12, 0, false);
    expect(camera.offset.x).toBeCloseTo(plain.offset.x + 30, 0);
  });

  it('carries on after a brisk pan, slows to a stop, and never leaves the bounds', () => {
    const camera = new Camera(1);
    const area = { minX: 0, minY: 0, maxX: 2000, maxY: 2000 };
    camera.centerOn({ x: 1000, y: 1000 }, 800, 600);
    camera.drag(-20, 0, 1000);
    camera.drag(-20, 0, 1016);
    camera.release(1020, true);
    const start = camera.offset.x;
    let now = 1020;
    while (camera.animating && now < 5000) {
      now += 16;
      camera.advance(now);
      camera.keepInView(area, 800, 600);
    }
    expect(camera.animating).toBe(false);
    expect(camera.offset.x).toBeLessThan(start - 20);
    expect(camera.offset.x).toBeGreaterThanOrEqual(800 - 2000);
    // At the edge a fling ends rather than pushing on.
    camera.drag(-3000, 0, 6000);
    camera.keepInView(area, 800, 600);
    camera.drag(-3000, 0, 6016);
    camera.release(6020, true);
    camera.keepInView(area, 800, 600);
    expect(camera.advance(6040)).toBe(false);
  });

  it('does not carry on for a slow or stale release, or when motion is reduced', () => {
    const slow = new Camera(1);
    slow.drag(1, 0, 0);
    slow.drag(1, 0, 16);
    slow.release(20, true);
    expect(slow.animating).toBe(false);
    const stale = new Camera(1);
    stale.drag(40, 0, 0);
    stale.drag(40, 0, 16);
    stale.release(500, true);
    expect(stale.animating).toBe(false);
    const reduced = new Camera(1);
    reduced.drag(40, 0, 0);
    reduced.drag(40, 0, 16);
    reduced.release(20, false);
    expect(reduced.animating).toBe(false);
  });
});

