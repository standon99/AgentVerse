// The old ICNS pixel format that macOS still wants for its two smallest sizes (`ic04`, 16 pixels,
// and `ic05`, 32 pixels): the four letters "ARGB", then the alpha, red, green and blue channels
// one after another, each packed with a run-length code. macOS 27 draws a PNG in those slots as
// noise, and Apple's own `iconutil` writes them in this form.
//
// The run-length code, per channel: a control byte below 128 means "copy the next control + 1
// bytes as they are"; a control byte of 128 or more means "repeat the next byte control - 125
// times" (3 to 130 times).
import { Img } from './img.mjs';

const MAGIC = Buffer.from('ARGB', 'latin1');
/** The channel order of the format, as offsets into this pipeline's RGBA pixels. */
const CHANNEL_OFFSETS = [3, 0, 1, 2];
const SHORTEST_RUN = 3;
const LONGEST_RUN = 130;
const LONGEST_COPY = 128;

/** How many times the value at `start` repeats from there on, up to the longest run the code can hold. */
function runLength(values, start) {
  let length = 1;
  while (length < LONGEST_RUN && start + length < values.length && values[start + length] === values[start]) {
    length += 1;
  }
  return length;
}

/** Packs one channel's bytes with the ICNS run-length code. */
export function packChannel(values) {
  const packed = [];
  let position = 0;
  while (position < values.length) {
    const repeats = runLength(values, position);
    if (repeats >= SHORTEST_RUN) {
      packed.push(repeats + 125, values[position]);
      position += repeats;
      continue;
    }
    // Copy bytes as they are until a run worth packing starts or the copy is as long as it may be.
    const start = position;
    while (position < values.length && position - start < LONGEST_COPY && runLength(values, position) < SHORTEST_RUN) {
      position += 1;
    }
    packed.push(position - start - 1, ...values.subarray(start, position));
  }
  return Buffer.from(packed);
}

/** Unpacks `count` bytes of one channel starting at `offset`; returns them with the offset after them. */
function unpackChannel(bytes, offset, count) {
  const values = Buffer.alloc(count);
  let filled = 0;
  let position = offset;
  while (filled < count) {
    if (position >= bytes.length) throw new Error('truncated ARGB channel');
    const control = bytes[position];
    position += 1;
    const length = control < 128 ? control + 1 : control - 125;
    if (filled + length > count) throw new Error('ARGB channel is longer than the image');
    if (control < 128) {
      if (position + length > bytes.length) throw new Error('truncated ARGB channel');
      bytes.copy(values, filled, position, position + length);
      position += length;
    } else {
      if (position >= bytes.length) throw new Error('truncated ARGB channel');
      values.fill(bytes[position], filled, filled + length);
      position += 1;
    }
    filled += length;
  }
  return { values, next: position };
}

/** True when an ICNS chunk's contents are in the ARGB form instead of a PNG. */
export function isArgb(bytes) {
  return bytes.length >= MAGIC.length && bytes.subarray(0, MAGIC.length).equals(MAGIC);
}

/** Writes an image's pixels in the ARGB form. */
export function encodeArgb(image) {
  const pixels = image.w * image.h;
  const channels = CHANNEL_OFFSETS.map((channelOffset) => {
    const values = Buffer.alloc(pixels);
    for (let pixel = 0; pixel < pixels; pixel++) {
      values[pixel] = image.data[pixel * 4 + channelOffset];
    }
    return packChannel(values);
  });
  return Buffer.concat([MAGIC, ...channels]);
}

/** Reads a square image of the given side from the ARGB form; fails if the data does not fill it exactly. */
export function decodeArgb(bytes, size) {
  if (!isArgb(bytes)) throw new Error('not ARGB icon data');
  const image = new Img(size, size);
  let offset = MAGIC.length;
  for (const channelOffset of CHANNEL_OFFSETS) {
    const { values, next } = unpackChannel(bytes, offset, size * size);
    for (let pixel = 0; pixel < values.length; pixel++) {
      image.data[pixel * 4 + channelOffset] = values[pixel];
    }
    offset = next;
  }
  if (offset !== bytes.length) throw new Error('unexpected bytes after the ARGB channels');
  return image;
}
