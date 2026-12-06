import { describe, expect, it } from 'vitest';
import { checkConventions, checkRgba, passesConventions } from './check.js';
import { decodeRows, encodeRows } from './encoding.js';
import { EditHistory } from './history.js';
import { PixelGrid } from './pixel-grid.js';
import { gridToRgba, rgbaToGrid } from './rgba.js';
import {
  autoOutline,
  clear,
  drawLine,
  drawRect,
  flipHorizontal,
  flipVertical,
  floodFill,
  mirror,
  outlineCoverage,
  replaceColour,
  resizeCanvas,
  resizeToFootprint,
  setPixel,
  shift,
} from './toolkit.js';

/** Grids from the encoding, so tests read as pictures. */
function g(...rows: string[]): PixelGrid {
  const d = decodeRows(rows);
  if (!d.ok) throw new Error(d.problems.join('; '));
  return d.grid;
}
const pic = (grid: PixelGrid): string[] => encodeRows(grid);

describe('PixelGrid', () => {
  it('is immutable: edits return new grids and leave the old one alone', () => {
    const a = PixelGrid.blank(3, 2);
    const b = setPixel(a, 1, 1, 5);
    expect(pic(a)).toEqual(['...', '...']);
    expect(pic(b)).toEqual(['...', '.E.']);
    const copy = b.indices();
    copy[0] = 9;
    expect(b.at(0, 0)).toBe(0);
    expect(b.at(-1, 0)).toBe(0);
    expect(setPixel(b, 1, 1, 5)).toBe(b);
    expect(setPixel(b, 9, 9, 5)).toBe(b);
  });

  it('rejects impossible sizes and data', () => {
    expect(() => PixelGrid.blank(0, 4)).toThrow(RangeError);
    expect(() => PixelGrid.blank(4, 9999)).toThrow(RangeError);
    expect(() => PixelGrid.fromIndices(2, 2, [1, 2, 3])).toThrow(/expected 4/);
    expect(() => PixelGrid.fromIndices(1, 1, [256])).toThrow(/not 0 to 255/);
    expect(() => PixelGrid.fromRows([[1, 2], [3]])).toThrow(/row 1/);
  });

  it('knows its bounds, histogram and opaque count', () => {
    const grid = g('....', '.AB.', '.A..');
    expect(grid.bounds()).toEqual({ x0: 1, y0: 1, x1: 2, y1: 2 });
    expect(grid.opaqueCount()).toBe(3);
    expect(grid.histogram().get(1)).toBe(2);
    expect(PixelGrid.blank(2, 2).bounds()).toBeNull();
  });
});

describe('toolkit', () => {
  it('draws lines, including off the canvas', () => {
    expect(pic(drawLine(PixelGrid.blank(4, 4), 0, 0, 3, 3, 1))).toEqual(['A...', '.A..', '..A.', '...A']);
    expect(pic(drawLine(PixelGrid.blank(4, 2), -2, 1, 5, 1, 2))).toEqual(['....', 'BBBB']);
  });

  it('draws rectangles outlined or filled, from corners in any order', () => {
    expect(pic(drawRect(PixelGrid.blank(4, 4), 3, 3, 0, 0, 1))).toEqual(['AAAA', 'A..A', 'A..A', 'AAAA']);
    expect(pic(drawRect(PixelGrid.blank(4, 3), 1, 0, 2, 1, 2, { filled: true }))).toEqual(['.BB.', '.BB.', '....']);
  });

  it('flood fills the 4-connected area only', () => {
    const grid = g('A..A', 'AAAA', '..A.');
    expect(pic(floodFill(grid, 1, 0, 3))).toEqual(['ACCA', 'AAAA', '..A.']);
    expect(pic(floodFill(grid, 0, 0, 2))).toEqual(['B..B', 'BBBB', '..B.']);
    expect(floodFill(grid, 0, 0, 1)).toBe(grid);
  });

  it('replaces a colour everywhere', () => {
    expect(pic(replaceColour(g('AB', 'BA'), 2, 3))).toEqual(['AC', 'CA']);
  });

  it('flips and mirrors', () => {
    const grid = g('AB.', 'C..');
    expect(pic(flipHorizontal(grid))).toEqual(['.BA', '..C']);
    expect(pic(flipVertical(grid))).toEqual(['C..', 'AB.']);
    expect(pic(mirror(grid, 'leftToRight'))).toEqual(['ABA', 'C.C']);
    expect(pic(mirror(grid, 'rightToLeft'))).toEqual(['.B.', '...']);
    expect(pic(mirror(g('AB', '..'), 'topToBottom'))).toEqual(['AB', 'AB']);
    expect(pic(mirror(g('AB', 'CD'), 'bottomToTop'))).toEqual(['CD', 'CD']);
  });

  it('shifts with wrap or clip', () => {
    const grid = g('AB.', '...');
    expect(pic(shift(grid, 2, 0, 'wrap'))).toEqual(['B.A', '...']);
    expect(pic(shift(grid, 2, 0, 'clip'))).toEqual(['..A', '...']);
    expect(pic(shift(grid, 0, 1, 'wrap'))).toEqual(['...', 'AB.']);
    expect(pic(shift(grid, 0, -1, 'wrap'))).toEqual(['...', 'AB.']);
    expect(shift(grid, 0, 0)).toBe(grid);
  });

  it('clears to transparent at the same size', () => {
    expect(pic(clear(g('AB', 'CD')))).toEqual(['..', '..']);
  });

  it('resizes the canvas keeping the art on the ground line, centred or left-aligned', () => {
    const grid = g('.A.', '.B.');
    expect(pic(resizeCanvas(grid, 5, 3))).toEqual(['.....', '..A..', '..B..']);
    expect(pic(resizeCanvas(grid, 5, 3, 'left'))).toEqual(['.....', '.A...', '.B...']);
    expect(pic(resizeCanvas(grid, 1, 1))).toEqual(['B']);
    const onTile = resizeToFootprint(PixelGrid.blank(32, 64), { w: 2, h: 2 }, 'tall');
    expect([onTile.width, onTile.height]).toEqual([64, 128]);
  });

  it('adds the one-pixel outline around the silhouette, once', () => {
    const grid = g('.....', '..F..', '.FF..', '.....');
    const once = autoOutline(grid);
    expect(pic(once)).toEqual(['..A..', '.AFA.', 'AFFA.', '.AA..']);
    expect(autoOutline(once).equals(once)).toBe(true);
    expect(outlineCoverage(once)).toBe(1);
    expect(outlineCoverage(grid)).toBe(0);
    expect(pic(autoOutline(g('...', '.F.', '...'), { diagonals: true, colour: 3 }))).toEqual(['CCC', 'CFC', 'CCC']);
  });
});

describe('RGBA', () => {
  it('round-trips a grid exactly, transparent pixels fully transparent', () => {
    const grid = g('.AN', 'w..');
    const rgba = gridToRgba(grid);
    expect(Array.from(rgba.data.slice(0, 8))).toEqual([0, 0, 0, 0, 0x2b, 0x25, 0x11, 255]);
    const back = rgbaToGrid(rgba);
    expect(back.ok && back.grid.equals(grid)).toBe(true);
  });

  it('refuses colours that are not exactly on the palette, saying where', () => {
    const rgba = gridToRgba(g('A'));
    const data = new Uint8Array(rgba.data);
    data[0] = 1;
    expect(rgbaToGrid({ width: 1, height: 1, data })).toEqual({ ok: false, problems: ['pixel 0,0 is not a palette colour'] });
    expect(rgbaToGrid({ width: 2, height: 1, data })).toMatchObject({ ok: false });
  });
});

describe('convention check', () => {
  const footprint = { w: 1, h: 1 };
  const good = (): PixelGrid => {
    // A small outlined block standing on the ground line of a 1x1 standard canvas.
    let grid = PixelGrid.blank(32, 64);
    grid = drawRect(grid, 10, 40, 21, 61, 16, { filled: true });
    grid = drawRect(grid, 10, 40, 15, 61, 18, { filled: true });
    grid = drawRect(grid, 17, 50, 18, 61, 12, { filled: true });
    return autoOutline(grid);
  };

  it('passes a piece drawn to the conventions', () => {
    expect(checkConventions(good(), { footprint, size: 'standard' })).toEqual([]);
    expect(passesConventions([])).toBe(true);
  });

  it('reports each departure, most serious first', () => {
    const codes = (grid: PixelGrid, size: 'standard' | 'tall' = 'standard'): string[] => checkConventions(grid, { footprint, size }).map((i) => i.code);
    expect(codes(PixelGrid.blank(32, 64))).toEqual(['empty']);
    expect(codes(good(), 'tall')).toEqual(['canvas_size']);
    expect(codes(drawRect(PixelGrid.blank(32, 64), 0, 0, 31, 63, 16, { filled: true }))).toEqual(expect.arrayContaining(['solid_block', 'touches_edge', 'no_outline']));
    expect(codes(setPixel(good(), 5, 50, 77))).toContain('off_palette');
    expect(codes(shift(good(), 0, -20))).toContain('no_ground_contact');
    expect(codes(shift(good(), -10, 0))).toContain('touches_edge');
    const speck = autoOutline(setPixel(PixelGrid.blank(32, 64), 16, 60, 16));
    expect(codes(speck)).toContain('too_small');
    const messages = checkConventions(shift(good(), -10, 0), { footprint }).map((i) => i.message).join(' ');
    expect(messages).toContain('left edge');
  });

  it('reports partial alpha and off-palette colours in raw pixels', () => {
    const data = new Uint8Array([0x2b, 0x25, 0x11, 255, 10, 200, 10, 128, 0, 0, 0, 0]);
    const issues = checkRgba({ width: 3, height: 1, data });
    expect(issues.map((i) => i.code)).toEqual(['off_palette', 'partial_alpha']);
    expect(issues[1]?.message).toContain('1 pixel is partly transparent');
  });
});

describe('EditHistory', () => {
  it('undoes and redoes, drops the redo branch on a new edit, and keeps at most the limit', () => {
    const h = new EditHistory('a', 3);
    for (const s of ['b', 'c', 'd', 'e']) h.push(s);
    expect(h.depth).toBe(3);
    expect([h.undo(), h.undo(), h.undo(), h.undo()]).toEqual(['d', 'c', 'b', 'b']);
    expect(h.canUndo).toBe(false);
    expect(h.redo()).toBe('c');
    h.push('x');
    expect(h.canRedo).toBe(false);
    expect(h.current).toBe('x');
    h.push('x');
    expect(h.depth).toBe(2);
    h.reset('z');
    expect([h.current, h.canUndo, h.canRedo]).toEqual(['z', false, false]);
    expect(() => new EditHistory('a', 0)).toThrow(RangeError);
  });
});
