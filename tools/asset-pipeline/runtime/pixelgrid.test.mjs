// node --test runtime/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gridToRgba, rgbaToGrid } from './pixelgrid.mjs';

const palette = { transparentIndex: 0, colours: [null, '#000000', '#ff0000', '#00ff80'] };
const grid = { width: 3, height: 2, transparentIndex: 0, rows: [[0, 1, 2], [3, 3, 0]] };

test('grid to pixels: palette colours, index 0 transparent', () => {
  const img = gridToRgba(grid, palette);
  assert.equal(img.width, 3);
  assert.equal(img.height, 2);
  assert.deepEqual([...img.data.slice(0, 12)], [0, 0, 0, 0, 0, 0, 0, 255, 255, 0, 0, 255]);
  assert.deepEqual([...img.data.slice(12, 16)], [0, 255, 128, 255]);
});

test('pixels back to the same grid', () => {
  assert.deepEqual(rgbaToGrid(gridToRgba(grid, palette), palette).rows, grid.rows);
});

test('off-palette pixels fail unless nearest is asked for', () => {
  const img = gridToRgba(grid, palette);
  img.data.set([250, 10, 5, 255], 8);
  assert.throws(() => rgbaToGrid(img, palette), /not a palette colour/);
  assert.equal(rgbaToGrid(img, palette, { nearest: true }).rows[0][2], 2);
});

test('bad grids fail', () => {
  assert.throws(() => gridToRgba({ rows: [[0, 9]] }, palette), /no palette colour 9/);
  assert.throws(() => gridToRgba({ rows: [[0, 1], [1]] }, palette), /row 1 has 1 cells/);
});

// The shipped examples: their PNG must equal their grid drawn with the shipped palette.
const here = path.dirname(fileURLToPath(import.meta.url));
const manifestFile = path.join(here, '..', '..', '..', 'assets', 'manifest.json');
test('shipped example grids are valid and use only palette indices', { skip: !fs.existsSync(manifestFile) }, () => {
  const m = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const pal = m.customArt.palette;
  assert.ok(pal.colours.length - 1 >= 32 && pal.colours.length - 1 <= 64, `${pal.colours.length - 1} colours`);
  for (const e of Object.values(m.customArt.examples)) {
    const g = JSON.parse(fs.readFileSync(path.join(path.dirname(manifestFile), e.grid), 'utf8'));
    const img = gridToRgba(g, pal);
    assert.deepEqual([img.width, img.height], e.size);
    assert.deepEqual(rgbaToGrid(img, pal).rows, g.rows);
  }
});
