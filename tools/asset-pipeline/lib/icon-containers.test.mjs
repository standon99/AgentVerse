import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeArgb } from './icns-argb.mjs';
import { readIcns, readIco, writeIcns, writeIco } from './icon-containers.mjs';
import { Img } from './img.mjs';

const testPng = (size) => new Img(size, size).fill(size % 255, 50, 100).toPng();

test('ICO preserves PNG bytes and entry order and encodes 256 as zero', () => {
  const entries = [3, 2, 256].map((size) => ({ size, png: testPng(size) }));
  const bytes = writeIco(entries);
  assert.equal(bytes.readUInt16LE(4), entries.length);
  assert.deepEqual([bytes[38], bytes[39]], [0, 0]);
  assert.deepEqual(readIco(bytes), entries);
  assert.throws(() => readIco(bytes.subarray(0, -1)), /bounds/);
});

test('ICNS preserves types and PNG bytes and includes headers in its lengths', () => {
  const chunks = [{ type: 'ic07', data: testPng(16) }, { type: 'ic11', data: testPng(32) }];
  const bytes = writeIcns(chunks);
  assert.equal(bytes.toString('ascii', 0, 4), 'icns');
  assert.equal(bytes.readUInt32BE(4), 8 + 16 + chunks[0].data.length + chunks[1].data.length);
  assert.deepEqual(readIcns(bytes), chunks.map((chunk, index) => ({
    ...chunk,
    size: [16, 32][index],
    length: 8 + chunk.data.length,
  })));
  assert.throws(() => readIcns(bytes.subarray(0, -1)), /total length/);
  bytes.writeUInt32BE(7, 12);
  assert.throws(() => readIcns(bytes), /chunk length/);
});

test('ICNS reads an ARGB chunk by its type and refuses ARGB data in a PNG chunk type', () => {
  const image = new Img(16, 16).fill(10, 20, 30, 255);
  const data = encodeArgb(image);
  assert.deepEqual(readIcns(writeIcns([{ type: 'ic04', data }])).map(({ type, size }) => [type, size]), [['ic04', 16]]);
  assert.throws(() => readIcns(writeIcns([{ type: 'ic05', data }])), /truncated/);
  assert.throws(() => readIcns(writeIcns([{ type: 'ic07', data }])), /not an ARGB chunk type/);
});
