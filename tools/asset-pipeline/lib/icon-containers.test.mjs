import assert from 'node:assert/strict';
import test from 'node:test';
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
  const chunks = [{ type: 'icp4', png: testPng(16) }, { type: 'ic11', png: testPng(32) }];
  const bytes = writeIcns(chunks);
  assert.equal(bytes.toString('ascii', 0, 4), 'icns');
  assert.equal(bytes.readUInt32BE(4), 8 + 16 + chunks[0].png.length + chunks[1].png.length);
  assert.deepEqual(readIcns(bytes), chunks.map((chunk, index) => ({
    ...chunk,
    size: [16, 32][index],
    length: 8 + chunk.png.length,
  })));
  assert.throws(() => readIcns(bytes.subarray(0, -1)), /total length/);
  bytes.writeUInt32BE(7, 12);
  assert.throws(() => readIcns(bytes), /chunk length/);
});
