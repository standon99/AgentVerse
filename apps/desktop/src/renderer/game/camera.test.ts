import { describe, expect, it } from 'vitest';
import { Camera, MAX_ZOOM, MIN_ZOOM } from './camera.js';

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
