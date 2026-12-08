import { PNG } from 'pngjs';
import { decodeArgb, isArgb } from './icns-argb.mjs';

/** The side in pixels of the two ICNS chunk types that hold ARGB data instead of a PNG. */
export const ARGB_CHUNK_SIZES = { ic04: 16, ic05: 32 };

/** Writes a Windows ICO containing PNG entries in the given order. */
export function writeIco(entries) {
  const directory = Buffer.alloc(6 + 16 * entries.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(entries.length, 4);
  let offset = directory.length;
  for (const [index, { size, png }] of entries.entries()) {
    const entry = 6 + 16 * index;
    const dimension = size === 256 ? 0 : size;
    directory[entry] = dimension;
    directory[entry + 1] = dimension;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(png.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  }
  return Buffer.concat([directory, ...entries.map(({ png }) => png)]);
}

function squarePngSize(png) {
  const { width, height } = PNG.sync.read(png);
  if (width !== height) throw new Error('icon PNG is not square');
  return width;
}

/** Reads ICO entry sizes and their original PNG bytes. */
export function readIco(bytes) {
  if (bytes.length < 6 || bytes.readUInt32LE(0) !== 0x00010000) throw new Error('invalid ICO header');
  const count = bytes.readUInt16LE(4);
  const directoryEnd = 6 + 16 * count;
  if (!count || directoryEnd > bytes.length) throw new Error('invalid ICO directory');
  return Array.from({ length: count }, (_, index) => {
    const entry = 6 + 16 * index;
    const size = bytes[entry] || 256;
    const length = bytes.readUInt32LE(entry + 8);
    const offset = bytes.readUInt32LE(entry + 12);
    if (offset < directoryEnd || !length || offset + length > bytes.length) throw new Error('invalid ICO entry bounds');
    const png = bytes.subarray(offset, offset + length);
    if (size !== (bytes[entry + 1] || 256) || size !== squarePngSize(png)) throw new Error('ICO entry size does not match its PNG');
    return { size, png };
  });
}

/** Writes a macOS ICNS from typed chunks; each chunk's `data` is a PNG, or ARGB data for `ic04` and `ic05`. */
export function writeIcns(chunks) {
  const header = Buffer.alloc(8);
  header.write('icns');
  header.writeUInt32BE(8 + chunks.reduce((total, { data }) => total + 8 + data.length, 0), 4);
  return Buffer.concat([header, ...chunks.flatMap(({ type, data }) => {
    const chunk = Buffer.alloc(8);
    chunk.write(type);
    chunk.writeUInt32BE(8 + data.length, 4);
    return [chunk, data];
  })]);
}

/** The side of the square image an ICNS chunk holds; fails if an ARGB chunk does not decode to its type's size. */
function chunkImageSize(type, data) {
  if (!isArgb(data)) return squarePngSize(data);
  const size = ARGB_CHUNK_SIZES[type];
  if (!size) throw new Error(`ICNS chunk ${type} holds ARGB data but is not an ARGB chunk type`);
  decodeArgb(data, size);
  return size;
}

/** Reads ICNS chunk types, lengths, image sizes and original chunk contents. */
export function readIcns(bytes) {
  if (bytes.length <= 8 || bytes.toString('latin1', 0, 4) !== 'icns' || bytes.readUInt32BE(4) !== bytes.length) {
    throw new Error('invalid ICNS header or total length');
  }
  const chunks = [];
  let offset = 8;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) throw new Error('truncated ICNS chunk header');
    const type = bytes.toString('latin1', offset, offset + 4);
    const length = bytes.readUInt32BE(offset + 4);
    if (length <= 8 || offset + length > bytes.length) throw new Error('invalid ICNS chunk length');
    const data = bytes.subarray(offset + 8, offset + length);
    chunks.push({ type, length, size: chunkImageSize(type, data), data });
    offset += length;
  }
  return chunks;
}
