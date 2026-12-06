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

  it('pans in whole pixels', () => {
    const camera = new Camera(2);
    camera.panBy(10.4, -3.6);
    expect(camera.offset).toEqual({ x: 10, y: -4 });
  });
});
