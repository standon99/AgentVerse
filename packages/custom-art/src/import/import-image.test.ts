import { describe, expect, it } from 'vitest';
import { canvasFor } from '../kit/conventions.js';
import { exampleOnCanvas, WORKED_EXAMPLES } from '../kit/examples.js';
import { isPaletteIndex, TRANSPARENT } from '../kit/palette.js';
import { gridToRgba, type RgbaImage } from '../grid/rgba.js';
import { importImage } from './import-image.js';

function image(width: number, height: number, pixel: (x: number, y: number) => [number, number, number, number]): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4);
  return { width, height, data };
}

describe('importImage', () => {
  it('shrinks a photo-like gradient onto the canvas: palette only, aspect kept, on the ground line, and says what changed', () => {
    // 300 x 200, smooth colour everywhere: no pixel is a palette colour.
    const photo = image(300, 200, (x, y) => [Math.round((x / 299) * 255), Math.round((y / 199) * 255), 120, 255]);
    const result = importImage(photo, { footprint: { w: 2, h: 2 }, size: 'standard' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { grid, report } = result;
    expect([grid.width, grid.height]).toEqual([64, 96]);
    for (const [index] of grid.histogram()) expect(index === TRANSPARENT || isPaletteIndex(index)).toBe(true);
    expect(report.method).toBe('downscale');
    // 300:200 into at most 62 wide keeps 3:2.
    expect(report.placed).toMatchObject({ width: 62, height: 41 });
    expect(grid.bounds()).toEqual({ x0: 1, y0: 96 - 1 - 41, x1: 62, y1: 94 });
    expect(report.offPalettePixels).toBe(300 * 200);
    expect(report.changedShare).toBe(1);
    expect(report.meanColourError).toBeGreaterThan(0);
    expect(report.coloursUsed).toBeGreaterThan(5);
    expect(report.warnings.join(' ')).toMatch(/shrunk from 300x200 to 62x41.*nearest palette colour/s);
  });

  it('keeps pixel art that is already on the palette and on the canvas exactly as it is', () => {
    const tower = WORKED_EXAMPLES.find((e) => e.id === 'stone_tower');
    if (tower === undefined) throw new Error('no tower');
    const grid = exampleOnCanvas(tower);
    const result = importImage(gridToRgba(grid), { footprint: { w: 2, h: 2 }, size: 'tall' });
    expect(result.ok && result.grid.equals(grid)).toBe(true);
    expect(result.ok && result.report).toMatchObject({ method: 'exact', changedShare: 0, offPalettePixels: 0, warnings: [] });
  });

  it('enlarges small pixel art by whole blocks, never blurring', () => {
    const tiny = image(8, 8, (x, y) => (x > 1 && x < 6 && y > 1 ? [0x6a, 0x75, 0x87, 255] : [0, 0, 0, 0]));
    const result = importImage(tiny, { footprint: { w: 1, h: 1 }, size: 'standard' });
    expect(result.ok && result.report).toMatchObject({ method: 'upscale', scale: 7, changedShare: 0 });
    expect(result.ok && [...result.grid.histogram().keys()].sort((a, b) => a - b)).toEqual([0, 16]);
  });

  it('turns a sprite with soft edges into hard ones and reports the partly transparent pixels', () => {
    const c = canvasFor({ w: 1, h: 1 }, 'standard');
    // Exactly canvas-sized, on-palette colour, with a feathered ring around a disc.
    const sprite = image(c.width, c.height, (x, y) => {
      const d = Math.hypot(x - 16, y - 40);
      if (d < 8) return [0x46, 0x82, 0x32, 255];
      if (d < 10) return [0x46, 0x82, 0x32, d < 9 ? 200 : 60];
      return [0, 0, 0, 0];
    });
    const result = importImage(sprite, { footprint: { w: 1, h: 1 }, size: 'standard', outline: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.method).toBe('exact');
    expect(result.report.partialAlphaPixels).toBeGreaterThan(0);
    expect(result.report.changedShare).toBeGreaterThan(0);
    expect(result.report.warnings.join(' ')).toContain('partly transparent');
    // Alpha 200 became opaque, alpha 60 transparent; the outline was added around the result.
    expect(result.grid.at(16, 40 - 8)).toBe(6);
    expect(result.grid.at(16, 40 - 9)).toBe(1);
    expect(result.grid.at(16, 40 - 10)).toBe(TRANSPARENT);
  });

  it('refuses what it cannot use, with a reason', () => {
    expect(importImage(image(4, 4, () => [0, 0, 0, 0]), { footprint: { w: 1, h: 1 }, size: 'flat' })).toMatchObject({ ok: false, message: expect.stringContaining('transparent') });
    expect(importImage({ width: 5000, height: 2, data: new Uint8Array(40000) }, { footprint: { w: 1, h: 1 }, size: 'flat' })).toMatchObject({ ok: false });
    expect(importImage({ width: 2, height: 2, data: new Uint8Array(3) }, { footprint: { w: 1, h: 1 }, size: 'flat' })).toMatchObject({ ok: false });
    expect(importImage(image(2, 2, () => [1, 1, 1, 255]), { footprint: { w: 6, h: 1 }, size: 'flat' })).toMatchObject({ ok: false });
  });
});
