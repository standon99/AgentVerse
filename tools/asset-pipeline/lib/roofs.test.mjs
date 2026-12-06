import assert from 'node:assert/strict';
import test from 'node:test';
import { Img } from './img.mjs';
import { gableRoof } from './roofs.mjs';

const dark = [31, 24, 21, 255];
const light = [142, 97, 63, 255];

test('the centred cut keeps both slopes and outlines both ends', () => {
  const sheet = new Img(280, 40);
  for (let x = 0; x < 8; x++) {
    const y = 27 + Math.floor(Math.abs(x - 3.5));
    sheet.fillRect(268 + x, y, 1, 3, ...light);
  }
  sheet.set(271, 27, ...dark);
  const { img, bottom } = gableRoof(sheet, { colour: 'blue_grey', pitch: 'shallow', width: 6 });
  assert.equal(img.w, 6);
  assert.deepEqual(Array.from({ length: img.w }, (_, x) => img.get(x, 0)[3]), [0, 0, 255, 255, 0, 0]);
  assert.deepEqual(bottom, [4, 3, 2, 2, 3, 4]);
  for (const x of [0, img.w - 1]) {
    for (let y = 2; y <= bottom[x]; y++) assert.deepEqual(img.get(x, y), dark);
  }
});

test('a width beyond either pitch limit is rejected', () => {
  const sheet = new Img(1, 1);
  assert.throws(() => gableRoof(sheet, { colour: 'blue_grey', pitch: 'steep', width: 113 }), /width.*112px.*steep/);
  assert.throws(() => gableRoof(sheet, { colour: 'blue_grey', pitch: 'shallow', width: 177 }), /width.*176px.*shallow/);
});
