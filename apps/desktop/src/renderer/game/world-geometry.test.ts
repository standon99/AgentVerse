import { describe, expect, it } from 'vitest';
import { feetPixel, tileAt, tileCentre, TILE_PX } from './world-geometry.js';

describe('tile coordinates', () => {
  it('puts the centre of a tile half a tile in from its top-left corner', () => {
    expect(tileCentre(3, 2)).toEqual({ x: 3.5 * TILE_PX, y: 2.5 * TILE_PX });
  });

  it('maps every pixel of a tile back to that tile, including its edges', () => {
    expect(tileAt({ x: 3 * TILE_PX, y: 2 * TILE_PX })).toEqual({ x: 3, y: 2 });
    expect(tileAt({ x: 4 * TILE_PX - 0.01, y: 3 * TILE_PX - 0.01 })).toEqual({ x: 3, y: 2 });
    expect(tileAt(tileCentre(7, 9))).toEqual({ x: 7, y: 9 });
  });

  it('stands feet on their own tile', () => {
    expect(tileAt(feetPixel(5, 6))).toEqual({ x: 5, y: 6 });
    expect(feetPixel(5, 6).x).toBe(tileCentre(5, 6).x);
  });
});
