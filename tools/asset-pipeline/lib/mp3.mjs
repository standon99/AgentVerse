// Stereo MP3 in plain Node with lamejs (a port of LAME, no native build). A constant bit rate and
// fixed settings make the same samples give the same bytes.
import { Mp3Encoder } from '@breezystack/lamejs';

/** Samples per MP3 frame; the encoder is fed whole frames. */
const FRAME = 1152;

const toInt16 = (samples) => Int16Array.from(samples, (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32768))));

/** The bytes of an MP3 at a constant `kbps`, from one Float32Array (-1 to 1) per channel. It runs a little
 * longer than the samples: the encoder starts with a short delay and pads the last frame. */
export function encodeMp3(channels, rate, kbps) {
  if (channels.length < 1 || channels.length > 2) throw new Error(`MP3 takes one or two channels, not ${channels.length}`);
  const encoder = new Mp3Encoder(channels.length, rate, kbps);
  const [left, right] = channels.map(toInt16);
  const parts = [];
  for (let at = 0; at < left.length; at += FRAME) {
    parts.push(Buffer.from(encoder.encodeBuffer(left.subarray(at, at + FRAME), right?.subarray(at, at + FRAME))));
  }
  parts.push(Buffer.from(encoder.flush()));
  return Buffer.concat(parts);
}
