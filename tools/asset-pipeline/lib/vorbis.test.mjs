import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { AUDIO_SOURCES } from './build-audio.mjs';
import { decodeVorbis } from './vorbis.mjs';

const source = (file) => fs.readFileSync(path.join(AUDIO_SOURCES, file));

test('decodes a hammer blow to its recorded length, rate and channels', async () => {
  const { rate, channels } = await decodeVorbis(source('hammer-wood-2-rubberduck.ogg'));
  assert.equal(rate, 48000);
  assert.equal(channels.length, 2);
  assert.equal(channels[0].length, 11112);
  assert.equal(channels[1].length, 11112);
  assert.ok(channels[0].some((v) => Math.abs(v) > 0.1), 'it holds a blow, not silence');
});

test('the same file decodes to the same samples twice', async () => {
  const [a, b] = [await decodeVorbis(source('hammer-wood-1-rubberduck.ogg')), await decodeVorbis(source('hammer-wood-1-rubberduck.ogg'))];
  assert.deepEqual(a.channels, b.channels);
});

test('refuses bytes that are not Ogg Vorbis', async () => {
  await assert.rejects(decodeVorbis(source('crickets-wolfgang.mp3')), /Ogg Vorbis/);
});
