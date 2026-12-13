import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeMp3 } from './mp3.mjs';

const RATE = 48000;
const tone = (seconds, hz) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => 0.3 * Math.sin((2 * Math.PI * hz * i) / RATE));

/** Bit rate (kbit/s), sample rate and channel count from the first frame header, for an MPEG 1 layer 3 stream. */
function firstFrame(bytes) {
  assert.equal(bytes[0], 0xff);
  assert.equal(bytes[1] & 0xfe, 0xfa, 'MPEG 1, layer 3');
  return {
    kbps: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320][bytes[2] >> 4],
    rate: [44100, 48000, 32000][(bytes[2] >> 2) & 3],
    channels: (bytes[3] >> 6) === 3 ? 1 : 2,
  };
}

test('writes a stereo MP3 at a constant 160 kbit/s at the given rate', () => {
  const bytes = encodeMp3([tone(1, 440), tone(1, 660)], RATE, 160);
  assert.deepEqual(firstFrame(bytes), { kbps: 160, rate: RATE, channels: 2 });
  const expected = (160000 / 8) * (1 + 0.05);
  assert.ok(Math.abs(bytes.length - expected) < expected * 0.1, `${bytes.length} bytes for one second`);
});

test('the same samples give the same bytes', () => {
  assert.ok(encodeMp3([tone(0.5, 300), tone(0.5, 500)], RATE, 160).equals(encodeMp3([tone(0.5, 300), tone(0.5, 500)], RATE, 160)));
});

test('refuses more than two channels', () => {
  assert.throws(() => encodeMp3([tone(0.1, 1), tone(0.1, 2), tone(0.1, 3)], RATE, 160), /one or two channels/);
});
