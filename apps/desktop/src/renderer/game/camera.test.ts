import { describe, expect, it } from 'vitest';
import { Camera, MAX_ZOOM, MIN_ZOOM, ZOOM_GLIDE_MS } from './camera.js';

describe('Camera', () => {
  it('round-trips between world and screen', () => {
    const camera = new Camera(3);
    camera.centerOn({ x: 100, y: 50 }, 800, 600);
    expect(camera.worldToScreen({ x: 100, y: 50 })).toEqual({ x: 400, y: 300 });
    expect(camera.screenToWorld({ x: 400, y: 300 })).toEqual({ x: 100, y: 50 });
  });

  it('zooms in integer steps around the cursor', () => {
    const camera = new Camera(2);
    camera.centerOn({ x: 0, y: 0 }, 800, 600);
    const anchor = { x: 520, y: 130 };
    const before = camera.screenToWorld(anchor);
    camera.zoomAt(anchor, 'in');
    expect(camera.zoom).toBe(3);
    const after = camera.worldToScreen(before);
    expect(Math.abs(after.x - anchor.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(after.y - anchor.y)).toBeLessThanOrEqual(0.5);
    expect(Number.isInteger(camera.offset.x)).toBe(true);
  });

  it('stays within the zoom limits', () => {
    const camera = new Camera(MAX_ZOOM);
    camera.zoomAt({ x: 0, y: 0 }, 'in');
    expect(camera.zoom).toBe(MAX_ZOOM);
    const low = new Camera(MIN_ZOOM);
    low.zoomAt({ x: 0, y: 0 }, 'out');
    expect(low.zoom).toBe(MIN_ZOOM);
  });

  it('keeps an area that fits on screen wholly on screen', () => {
    const area = { minX: 0, minY: 0, maxX: 100, maxY: 50 };
    const camera = new Camera(2);
    camera.centerOn({ x: 50, y: 25 }, 800, 600);
    camera.panBy(-1000, 1000);
    camera.keepInView(area, 800, 600);
    expect(camera.worldToScreen({ x: 0, y: 0 }).x).toBe(0);
    expect(camera.worldToScreen({ x: 100, y: 50 }).y).toBe(600);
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
  it('glides to the next whole zoom around the cursor and lands on whole pixels', () => {
    const camera = new Camera(2);
    camera.centerOn({ x: 0, y: 0 }, 800, 600);
    const anchor = { x: 520, y: 130 };
    const world = camera.screenToWorld(anchor);
    camera.glideZoomAt(anchor, 'in', 1000);
    expect(camera.advance(1000 + ZOOM_GLIDE_MS / 2)).toBe(true);
    expect(camera.zoom).toBeGreaterThan(2);
    expect(camera.zoom).toBeLessThan(3);
    camera.advance(1000 + ZOOM_GLIDE_MS);
    expect(camera.animating).toBe(false);
    expect(camera.zoom).toBe(3);
    expect(Number.isInteger(camera.offset.x) && Number.isInteger(camera.offset.y)).toBe(true);
    const after = camera.worldToScreen(world);
    expect(Math.abs(after.x - anchor.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(after.y - anchor.y)).toBeLessThanOrEqual(0.5);
  });

  it('adds up notches that arrive during a glide and respects the limits', () => {
    const camera = new Camera(2);
    camera.glideZoomAt({ x: 0, y: 0 }, 'in', 0);
    camera.glideZoomAt({ x: 0, y: 0 }, 'in', 20);
    camera.advance(20 + ZOOM_GLIDE_MS);
    expect(camera.zoom).toBe(4);
    for (let i = 0; i < 6; i++) camera.glideZoomAt({ x: 0, y: 0 }, 'in', 500);
    camera.advance(5000);
    expect(camera.zoom).toBe(MAX_ZOOM);
  });

  it('keeps a pan during a glide', () => {
    const camera = new Camera(2);
    camera.glideZoomAt({ x: 100, y: 100 }, 'in', 0);
    camera.advance(40);
    camera.panBy(30, 0);
    camera.advance(ZOOM_GLIDE_MS);
    const plain = new Camera(2);
    plain.zoomAt({ x: 100, y: 100 }, 'in');
    expect(camera.offset.x).toBe(plain.offset.x + 30);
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

