// 16 bit PCM WAV files in plain Node: read one, find where each blow lands, cut the blows out
// as short mono clips and write WAV files back. No dependencies; the same input gives the same bytes.

/** Each clip starts this long before its blow lands. */
export const PRE_ROLL_SEC = 0.01;
/** ...and runs this long after it, unless the next blow comes sooner. */
export const BLOW_SEC = 0.7;
export const FADE_IN_SEC = 0.005;
export const FADE_OUT_SEC = 0.06;
/** A blow starts where the sound first reaches this share of the loudest sample... */
export const ONSET_SHARE = 0.25;
/** ...after at least this long below it. */
export const QUIET_GAP_SEC = 0.25;

/** Sample rate and one Float32Array per channel (-1 to 1) from the bytes of a 16 bit PCM WAV. */
export function readWav(bytes) {
  if (bytes.length < 12 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') throw new Error('not a RIFF WAVE file');
  let format;
  let data;
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = bytes.toString('ascii', at, at + 4);
    const size = bytes.readUInt32LE(at + 4);
    const body = at + 8;
    if (id === 'fmt ') format = { code: bytes.readUInt16LE(body), channels: bytes.readUInt16LE(body + 2), rate: bytes.readUInt32LE(body + 4), bits: bytes.readUInt16LE(body + 14) };
    else if (id === 'data') data = bytes.subarray(body, Math.min(bytes.length, body + size));
    at = body + size + (size & 1);
  }
  if (!format || !data) throw new Error('WAV file without a fmt or data chunk');
  if (format.code !== 1 || format.bits !== 16 || format.channels < 1) throw new Error('only 16 bit PCM WAV files are supported');
  const frames = Math.floor(data.length / (2 * format.channels));
  const channels = Array.from({ length: format.channels }, () => new Float32Array(frames));
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < format.channels; c++) channels[c][i] = data.readInt16LE((i * format.channels + c) * 2) / 32768;
  }
  return { rate: format.rate, channels };
}

/** The average of the channels. */
export function mixToMono(channels) {
  const out = new Float32Array(channels[0]?.length ?? 0);
  for (const channel of channels) for (let i = 0; i < out.length; i++) out[i] += channel[i] / channels.length;
  return out;
}

/** Sample index of every blow: the first sample at `ONSET_SHARE` of the peak after a quiet gap. */
export function findOnsets(samples, rate) {
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  if (peak === 0) return [];
  const level = peak * ONSET_SHARE;
  const gap = Math.round(QUIET_GAP_SEC * rate);
  const onsets = [];
  let lastLoud = -Infinity;
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]) < level) continue;
    if (i - lastLoud >= gap) onsets.push(i);
    lastLoud = i;
  }
  return onsets;
}

/** One blow from just before `onset` to `BLOW_SEC` after it or to just before `next`, faded in and out. */
export function cutBlow(samples, rate, onset, next) {
  const pre = Math.round(PRE_ROLL_SEC * rate);
  const start = Math.max(0, onset - pre);
  const end = Math.min(samples.length, onset + Math.round(BLOW_SEC * rate), next === undefined ? Infinity : next - pre);
  const clip = samples.slice(start, end);
  const fadeIn = Math.min(clip.length, Math.round(FADE_IN_SEC * rate));
  const fadeOut = Math.min(clip.length, Math.round(FADE_OUT_SEC * rate));
  for (let i = 0; i < fadeIn; i++) clip[i] *= i / fadeIn;
  for (let i = 0; i < fadeOut; i++) clip[clip.length - 1 - i] *= i / fadeOut;
  return clip;
}

/** The bytes of a 16 bit PCM WAV with one Float32Array (-1 to 1) per channel. */
export function writeWav(channels, rate) {
  const frames = channels[0].length;
  const width = channels.length * 2;
  const bytes = Buffer.alloc(44 + frames * width);
  bytes.write('RIFF', 0, 'ascii');
  bytes.writeUInt32LE(36 + frames * width, 4);
  bytes.write('WAVEfmt ', 8, 'ascii');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(channels.length, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * width, 28);
  bytes.writeUInt16LE(width, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36, 'ascii');
  bytes.writeUInt32LE(frames * width, 40);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels.length; c++) bytes.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(channels[c][i] * 32768))), 44 + i * width + c * 2);
  }
  return bytes;
}

/** The first `count` blows of a WAV recording, each as the bytes of its own mono WAV at the source rate. */
export function cutBlows(bytes, count) {
  const { rate, channels } = readWav(bytes);
  const mono = mixToMono(channels);
  const onsets = findOnsets(mono, rate);
  if (onsets.length < count) throw new Error(`found ${onsets.length} blows, need ${count}`);
  return onsets.slice(0, count).map((onset, i) => writeWav([cutBlow(mono, rate, onset, onsets[i + 1])], rate));
}
