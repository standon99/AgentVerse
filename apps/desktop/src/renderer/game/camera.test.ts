import { describe, expect, it } from 'vitest';
import { Camera, MAGNET, MAX_ZOOM, MIN_ZOOM, SETTLE_AFTER_MS, ZOOM_GLIDE_MS, magnetLevel, minimumZoom, steppedLevel } from './camera.js';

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
    const low = new Camera(1);
    low.keepInView({ minX: 0, minY: 0, maxX: 2048, maxY: 1280 }, 2000, 1235);
    low.zoomBy({ x: 0, y: 0 }, 1 / 1.12, 0, false);
    expect(low.zoom).toBe(2000 / 2048);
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
    expect(steppedLevel(1, 'out')).toBe(0);
    expect(steppedLevel(0.75, 'in')).toBe(1);
    expect(steppedLevel(MAX_ZOOM, 'in')).toBe(MAX_ZOOM);
  });

  it('uses the larger of the two coverage ratios, including fractions below one', () => {
    expect(minimumZoom(2000, 1235, 2048, 1280)).toBe(0.9765625);
    expect(minimumZoom(1000, 1235, 2048, 1280)).toBe(1235 / 1280);
    expect(minimumZoom(800, 600, 2048, 1280)).toBeLessThan(0.75);
  });

  it('publishes the current viewport floor for render texture sizing', () => {
    const camera = new Camera(2);
    const map = { minX: 0, minY: 0, maxX: 2048, maxY: 1280 };
    camera.keepInView(map, 800, 500);
    camera.prepareRender();
    expect(MIN_ZOOM).toBe(800 / 2048);
    camera.keepInView(map, 2000, 1235);
    camera.prepareRender();
    expect(MIN_ZOOM).toBe(2000 / 2048);
  });

  it('raises zoom on resize and preserves the old centre when possible', () => {
    const camera = new Camera(0.5);
    const map = { minX: 0, minY: 0, maxX: 2048, maxY: 1280 };
    camera.keepInView(map, 800, 500);
    const centre = { x: 1024, y: 640 };
    camera.centerOn(centre, 800, 500);
    camera.zoomToLevel({ x: 400, y: 250 }, 0.4, 0, true);
    camera.keepInView(map, 2000, 1235);
    expect(camera.advance(200)).toBe(false);
    expect(camera.zoom).toBe(0.9765625);
    const screen = camera.worldToScreen(centre);
    expect(screen.x).toBe(1000);
    expect(Math.abs(screen.y - 617.5)).toBeLessThanOrEqual(0.5);
  });

  it('clamps panel shifts, focus pans and reset zoom against the full window', () => {
    const camera = new Camera(3);
    camera.keepInView({ minX: 0, minY: 0, maxX: 600, maxY: 400 }, 1250, 900);
    camera.zoomToLevel({ x: 450, y: 450 }, 2, 0, false);
    expect(camera.zoom).toBe(2.25);
    camera.panBy(-220, 0);
    camera.panToShow({ x: 575, y: 200 }, 950, 900, 40);
    expect(camera.worldToScreen({ x: 600, y: 400 })).toEqual({ x: 1250, y: 900 });
    camera.panBy(1000, 1000);
    expect(camera.offset).toEqual({ x: 0, y: 0 });
  });

  it('clamps every zoom glide frame, including at fractional edges', () => {
    const camera = new Camera(2);
    camera.keepInView({ minX: 0, minY: 0, maxX: 333, maxY: 201 }, 411, 267);
    camera.zoomBy({ x: 410, y: 266 }, 0.1, 0, true);
    for (let time = 0; time <= 300; time += 10) {
      camera.advance(time);
      expect(camera.originX).toBeLessThanOrEqual(0);
      expect(camera.originY).toBeLessThanOrEqual(0);
      const edge = camera.worldToScreen({ x: 333, y: 201 });
      expect(edge.x).toBeGreaterThanOrEqual(411);
      expect(edge.y).toBeGreaterThanOrEqual(267);
    }
    expect(camera.zoom).toBe(267 / 201);
  });

  it('skips a magnet level below the coverage minimum', () => {
    const camera = new Camera(1.1);
    camera.keepInView({ minX: 0, minY: 0, maxX: 400, maxY: 400 }, 404, 400);
    camera.zoomBy({ x: 202, y: 200 }, 1.03 / 1.1, 0, false);
    expect(camera.advance(SETTLE_AFTER_MS)).toBe(false);
    expect(camera.zoom).toBeCloseTo(1.03);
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
  it('centres a point in the area beside an open panel without changing zoom', () => {
    const camera = new Camera(2);
    const point = { x: 400, y: 250 };
    camera.glideToCentre(point, 400, 300, 1000, true);
    expect(camera.centring).toBe(true);
    camera.advance(1000 + ZOOM_GLIDE_MS / 2);
    expect(camera.worldToScreen(point).x).toBeGreaterThan(200);
    camera.advance(1000 + ZOOM_GLIDE_MS);
    expect(camera.worldToScreen(point)).toEqual({ x: 200, y: 150 });
    expect(camera.zoom).toBe(2);
    expect(camera.centring).toBe(false);
    camera.glideToCentre(point, 600, 300, 2000, false);
    expect(camera.worldToScreen(point)).toEqual({ x: 300, y: 150 });
    expect(camera.animating).toBe(false);
  });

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
    camera.keepInView(area, 800, 600);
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

  it('follows fingers at once, then eases onto a whole level they stopped close to', () => {
    const camera = new Camera(2);
    camera.zoomBy({ x: 100, y: 100 }, 1.02, 1000, false, true);
    expect(camera.zoom).toBeCloseTo(2.04);
    const settled = 1000 + SETTLE_AFTER_MS;
    camera.advance(settled);
    expect(camera.zoom).toBeCloseTo(2.04);
    expect(camera.targetZoom).toBe(2);
    camera.advance(settled + ZOOM_GLIDE_MS);
    expect(camera.zoom).toBe(2);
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
