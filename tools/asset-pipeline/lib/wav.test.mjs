import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { AUDIO_SOURCES } from './build-audio.mjs';
import { BLOW_SEC, FADE_IN_SEC, FADE_OUT_SEC, PRE_ROLL_SEC, cutBlow, cutBlows, findOnsets, mixToMono, readWav, writeWav } from './wav.mjs';

const RATE = 8000;

/** A stereo 16 bit WAV with a decaying blow at each time; the right channel is half the left. */
function stereoBlows(times, seconds) {
  const frames = Math.round(seconds * RATE);
  const bytes = Buffer.alloc(44 + frames * 4);
  bytes.write('RIFF', 0, 'ascii');
  bytes.writeUInt32LE(36 + frames * 4, 4);
  bytes.write('WAVEfmt ', 8, 'ascii');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(2, 22);
  bytes.writeUInt32LE(RATE, 24);
  bytes.writeUInt32LE(RATE * 4, 28);
  bytes.writeUInt16LE(4, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36, 'ascii');
  bytes.writeUInt32LE(frames * 4, 40);
  for (let i = 0; i < frames; i++) {
    let v = 0.001 * Math.sin(i);
    for (const t of times) {
      const k = i - Math.round(t * RATE);
      if (k >= 0) v += 0.5 * Math.exp(-k / (0.03 * RATE)) * Math.sin(k * 0.9);
    }
    bytes.writeInt16LE(Math.round(v * 16384), 44 + i * 4);
    bytes.writeInt16LE(Math.round(v * 8192), 46 + i * 4);
  }
  return bytes;
}

test('reads the fmt and data chunks of a stereo WAV', () => {
  const { rate, channels } = readWav(stereoBlows([0.1], 0.5));
  assert.equal(rate, RATE);
  assert.equal(channels.length, 2);
  assert.equal(channels[0].length, 4000);
  assert.throws(() => readWav(Buffer.from('not a wav file at all')), /RIFF/);
});

test('finds each blow from the amplitude, not from given times', () => {
  const { channels } = readWav(stereoBlows([0.3, 1.05, 1.9], 2.5));
  const onsets = findOnsets(mixToMono(channels), RATE);
  assert.equal(onsets.length, 3);
  for (const [i, t] of [0.3, 1.05, 1.9].entries()) assert.ok(Math.abs(onsets[i] / RATE - t) < 0.002, `blow ${i} at ${onsets[i] / RATE}`);
});

test('cuts mono blows 10 ms before each onset to 0.7 s after, faded in and out', () => {
  const bytes = stereoBlows([0.3, 1.05, 1.9, 2.7], 3);
  const blows = cutBlows(bytes, 3);
  assert.equal(blows.length, 3);
  const pre = Math.round(PRE_ROLL_SEC * RATE);
  const expected = pre + Math.round(BLOW_SEC * RATE);
  const mono = mixToMono(readWav(bytes).channels);
  const onsets = findOnsets(mono, RATE);
  const fadeIn = Math.round(FADE_IN_SEC * RATE);
  const fadeOut = Math.round(FADE_OUT_SEC * RATE);
  for (const [b, blow] of blows.entries()) {
    const { rate, channels } = readWav(blow);
    const clip = channels[0];
    assert.equal(rate, RATE);
    assert.equal(channels.length, 1);
    assert.equal(clip.length, expected);
    const source = mono.subarray(onsets[b] - pre, onsets[b] - pre + expected);
    const near = (got, want) => assert.ok(Math.abs(got - want) <= 1 / 32768, `${got} vs ${want}`);
    for (let i = 0; i < fadeIn; i++) near(clip[i], source[i] * (i / fadeIn));
    for (let i = 0; i < fadeOut; i++) near(clip[expected - 1 - i], source[expected - 1 - i] * (i / fadeOut));
    for (let i = fadeIn; i < expected - fadeOut; i++) near(clip[i], source[i]);
  }
  assert.deepEqual(cutBlows(bytes, 3), blows, 'the same input gives the same bytes');
});

test('stops a blow just before the next one when that comes sooner than 0.7 s', () => {
  const mono = new Float32Array(RATE);
  const clip = cutBlow(mono, RATE, 1000, 3000);
  assert.equal(clip.length, 3000 - 80 - (1000 - 80));
});

test('the mixed clip averages the channels', () => {
  const mono = mixToMono([Float32Array.from([0.5, -0.2]), Float32Array.from([0.1, 0.2])]);
  assert.deepEqual(Array.from(mono, (v) => Math.round(v * 1000) / 1000), [0.3, 0]);
  const round = readWav(writeWav([Float32Array.from([0.25, -0.5])], RATE)).channels[0];
  assert.deepEqual(Array.from(round), [0.25, -0.5]);
});

test('writes stereo WAV files with the channels interleaved', () => {
  const { rate, channels } = readWav(writeWav([Float32Array.from([0.25, -0.5]), Float32Array.from([-0.25, 0.5])], RATE));
  assert.equal(rate, RATE);
  assert.deepEqual(channels.map((c) => Array.from(c)), [[0.25, -0.5], [-0.25, 0.5]]);
});

test('finds the four blows of the pick recording near where they were heard', () => {
  const { rate, channels } = readWav(fs.readFileSync(path.join(AUDIO_SOURCES, 'pick-hitting-rock-spookymodem.wav')));
  const onsets = findOnsets(mixToMono(channels), rate).map((i) => i / rate);
  assert.equal(onsets.length, 4);
  for (const [i, t] of [0.44, 1.52, 2.54, 3.52].entries()) assert.ok(Math.abs(onsets[i] - t) < 0.05, `blow ${i} at ${onsets[i]}`);
});
