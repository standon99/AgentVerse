import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeArgb, encodeArgb, isArgb, packChannel } from './icns-argb.mjs';
import { Img } from './img.mjs';

/** A small image with flat areas, a gradient and single odd pixels, so runs and copies both occur. */
function sampleImage(size) {
  const image = new Img(size, size).fill(34, 42, 74, 255);
  for (let x = 0; x < size; x++) {
    image.set(x, 3, x * 7 % 256, 255 - x, x, x % 2 ? 255 : 128);
  }
  image.set(1, 1, 255, 207, 77, 0);
  image.set(size - 1, size - 1, 1, 2, 3, 4);
  return image;
}

test('a run of equal bytes packs to a repeat code, and other bytes are copied as they are', () => {
  assert.deepEqual([...packChannel(Buffer.from([7, 7, 7]))], [128, 7]);
  assert.deepEqual([...packChannel(Buffer.from([1, 2, 2, 3]))], [3, 1, 2, 2, 3]);
  assert.deepEqual([...packChannel(Buffer.from([9, 5, 5, 5, 5, 8]))], [0, 9, 129, 5, 0, 8]);
});

test('runs longer than 130 and copies longer than 128 are split', () => {
  assert.deepEqual([...packChannel(Buffer.alloc(133, 4))], [255, 4, 128, 4]);
  const distinct = Buffer.from(Array.from({ length: 130 }, (_, index) => index));
  const packed = packChannel(distinct);
  assert.equal(packed[0], 127);
  assert.equal(packed[129], 1);
  assert.equal(packed.length, 132);
});

test('an image survives writing and reading, channel for channel', () => {
  for (const size of [16, 32]) {
    const image = sampleImage(size);
    const bytes = encodeArgb(image);
    assert.equal(bytes.toString('latin1', 0, 4), 'ARGB');
    assert.ok(isArgb(bytes));
    assert.deepEqual(decodeArgb(bytes, size).data, image.data);
  }
});

test('a flat image packs far below its raw size and a PNG is not taken for ARGB', () => {
  const flat = new Img(32, 32).fill(1, 2, 3, 255);
  assert.ok(encodeArgb(flat).length < 100);
  assert.equal(isArgb(flat.toPng()), false);
});

test('data that is cut short, too long or for another size is refused', () => {
  const bytes = encodeArgb(sampleImage(16));
  assert.throws(() => decodeArgb(bytes.subarray(0, -1), 16), /truncated/);
  assert.throws(() => decodeArgb(Buffer.concat([bytes, Buffer.from([0])]), 16), /unexpected bytes/);
  assert.throws(() => decodeArgb(bytes, 32), /truncated/);
  assert.throws(() => decodeArgb(encodeArgb(sampleImage(32)), 16), /longer than the image|unexpected bytes/);
  assert.throws(() => decodeArgb(Buffer.from('nope'), 16), /not ARGB/);
});
