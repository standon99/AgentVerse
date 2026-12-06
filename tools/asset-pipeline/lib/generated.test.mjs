import assert from 'node:assert/strict';
import test from 'node:test';
import { Img } from './img.mjs';
import { closeOutline, contentBox, crop, footColumn, keepLargestShape, paletteMatcher, reduceToGrid, removeSpecks, sheetCells } from './generated.mjs';

test('reduceToGrid snaps four flat blocks to the palette and leaves mostly transparent blocks empty', () => {
  const image = new Img(16, 16);
  const blocks = [[240, 8, 10], [10, 242, 8], [7, 10, 244], [239, 244, 241]];
  blocks.forEach((colour, index) => image.fillRect(index % 2 * 8, Math.floor(index / 2) * 8, 8, 8, ...colour));
  const match = paletteMatcher(['#ff0000', '#00ff00', '#0000ff', '#ffffff']);
  const reduced = reduceToGrid(image, 8, match);
  assert.deepEqual([reduced.w, reduced.h], [2, 2]);
  assert.deepEqual([...reduced.data], [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]);

  for (let y = 8; y < 16; y++) for (let x = 8; x < 16; x++) image.set(x, y, 0, 0, 0, 0);
  image.set(11, 11, 255, 255, 255);
  assert.deepEqual(reduceToGrid(image, 8, match).get(1, 1), [0, 0, 0, 0]);
});

test('removeSpecks removes a lone pixel and keeps a 2x2 square', () => {
  const image = new Img(6, 6);
  image.fillRect(0, 0, 2, 2, 255, 255, 255);
  image.set(5, 5, 255, 255, 255);
  assert.deepEqual(contentBox(removeSpecks(image)), { x: 0, y: 0, w: 2, h: 2 });
});

test('keepLargestShape drops the smaller of two shapes', () => {
  const image = new Img(9, 9);
  image.fillRect(0, 0, 2, 2, 255, 255, 255);
  image.fillRect(4, 4, 3, 3, 255, 255, 255);
  assert.deepEqual(contentBox(keepLargestShape(image)), { x: 4, y: 4, w: 3, h: 3 });
});

test('contentBox and crop find and extract the exact bounds', () => {
  const image = new Img(7, 7);
  assert.equal(contentBox(image), null);
  image.set(2, 3, 255, 0, 0);
  image.set(4, 4, 0, 0, 255);
  const box = contentBox(image);
  assert.deepEqual(box, { x: 2, y: 3, w: 3, h: 2 });
  const cut = crop(image, box);
  assert.deepEqual([cut.w, cut.h], [3, 2]);
  assert.deepEqual(cut.get(0, 0), [255, 0, 0, 255]);
  assert.deepEqual(cut.get(2, 1), [0, 0, 255, 255]);
});

test('closeOutline darkens a pale edge and leaves an interior pixel alone', () => {
  const image = new Img(3, 3).fill(255, 255, 255);
  const outlined = closeOutline(image, '#261f14');
  assert.deepEqual(outlined.get(0, 1), [38, 31, 20, 255]);
  assert.deepEqual(outlined.get(1, 1), [255, 255, 255, 255]);
});

test('footColumn follows the trunk under a wide canopy', () => {
  const image = new Img(12, 9);
  image.fillRect(0, 0, 12, 5, 0, 128, 0);
  image.fillRect(2, 5, 3, 4, 128, 64, 0);
  assert.equal(footColumn(image), 3);
});

test('sheetCells cuts in reading order', () => {
  const image = new Img(4, 4);
  for (let index = 0; index < 4; index++) image.fillRect(index % 2 * 2, Math.floor(index / 2) * 2, 2, 2, index + 1, 0, 0);
  assert.deepEqual(sheetCells(image, 2, 2).map((cell) => [cell.w, cell.h, cell.get(1, 1)[0]]),
    [[2, 2, 1], [2, 2, 2], [2, 2, 3], [2, 2, 4]]);
});

test('paletteMatcher returns an exact palette colour unchanged', () => {
  assert.deepEqual(paletteMatcher([null, '#123456', '#00ff00'])([18, 52, 86]), [18, 52, 86]);
});
