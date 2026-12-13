import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ALLOWED_LICENCES } from '../runtime/licences.mjs';
import { AUDIO_SOURCES, audioCredit, buildAudio } from './build-audio.mjs';
import { audioErrors, audioFilesOf, creditErrors, isAudioFile } from './check-files.mjs';
import { soundCredits } from './credits.mjs';
import { decodeVorbis } from './vorbis.mjs';
import { readWav } from './wav.mjs';

const allowed = new Set(ALLOWED_LICENCES);

async function built() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'agentverse-audio-'));
  const files = {};
  try {
    const audio = await buildAudio(out, files);
    const bytes = Object.fromEntries(Object.keys(files).map((f) => [f, fs.readFileSync(path.join(out, f))]));
    return { audio, files, bytes };
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}

/** The 16 bit value a sample is written as. */
const pcm = (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32768)));
const firstSound = (samples) => samples.findIndex((v) => v !== 0);

test('ships the birds as MP3, the hammer blows as WAV, the crickets unchanged and three mono pick blows', async () => {
  const { audio, files, bytes } = await built();
  assert.deepEqual(audioFilesOf(audio.birds), ['audio/birds.mp3']);
  assert.deepEqual(audioFilesOf(audio.crickets), ['audio/crickets.mp3']);
  assert.deepEqual(audioFilesOf(audio.pick), ['audio/pick.1.wav', 'audio/pick.2.wav', 'audio/pick.3.wav']);
  assert.deepEqual(audioFilesOf(audio.hammer), ['audio/hammer.1.wav', 'audio/hammer.2.wav']);
  assert.deepEqual(Object.keys(files).sort(), ['audio/birds.mp3', 'audio/crickets.mp3', 'audio/hammer.1.wav', 'audio/hammer.2.wav', 'audio/pick.1.wav', 'audio/pick.2.wav', 'audio/pick.3.wav']);
  assert.ok(bytes['audio/crickets.mp3'].equals(fs.readFileSync(path.join(AUDIO_SOURCES, 'crickets-wolfgang.mp3'))));
  for (const n of [1, 2, 3]) {
    const { rate, channels } = readWav(bytes[`audio/pick.${n}.wav`]);
    assert.equal(rate, 44100);
    assert.equal(channels.length, 1);
    assert.ok(channels[0].length <= Math.round(0.71 * 44100));
  }
  assert.deepEqual((await built()).bytes, bytes, 'a second build writes the same bytes');
});

test('the hammer WAVs hold the decoded recording sample for sample, with nothing added before the blow', async () => {
  const { bytes } = await built();
  for (const [n, file] of [[1, 'hammer-wood-1-rubberduck.ogg'], [2, 'hammer-wood-2-rubberduck.ogg']]) {
    const source = await decodeVorbis(fs.readFileSync(path.join(AUDIO_SOURCES, file)));
    const wav = readWav(bytes[`audio/hammer.${n}.wav`]);
    assert.equal(wav.rate, source.rate);
    assert.equal(wav.channels.length, 2);
    for (const [c, channel] of wav.channels.entries()) {
      assert.equal(channel.length, source.channels[c].length);
      const expected = source.channels[c].map(pcm);
      assert.equal(firstSound(channel.map((v) => v * 32768)), firstSound(expected));
      assert.ok(expected.every((v, i) => v === channel[i] * 32768), 'every sample equals the decoded source');
    }
  }
});

test('the birds MP3 is stereo at the recording rate and 160 kbit/s, a little longer than the recording', async () => {
  const { bytes } = await built();
  const mp3 = bytes['audio/birds.mp3'];
  assert.equal(mp3[0], 0xff);
  assert.equal(mp3[2] >> 4, 10, '160 kbit/s');
  assert.equal((mp3[2] >> 2) & 3, 1, '48 kHz');
  assert.notEqual(mp3[3] >> 6, 3, 'not mono');
  const seconds = (mp3.length * 8) / 160000;
  assert.ok(Math.abs(seconds - 30.72) < 0.1, `${seconds} s`);
});

test('credits each sound like third-party art, with the CC-BY attribution for the pick', async () => {
  const { files } = await built();
  for (const [f, e] of Object.entries(files)) {
    assert.equal(e.kind, 'audio');
    assert.deepEqual(creditErrors(f, e.credits, allowed), []);
  }
  assert.equal(files['audio/crickets.mp3'].origin, 'source');
  for (const f of ['audio/birds.mp3', 'audio/hammer.1.wav', 'audio/hammer.2.wav', 'audio/pick.1.wav']) assert.equal(files[f].origin, 'derived');
  const pick = files['audio/pick.2.wav'].credits[0];
  assert.deepEqual(pick.authors, ['spookymodem']);
  assert.deepEqual(pick.usedUnder, ['CC-BY 3.0']);
  assert.deepEqual(pick.urls, ['https://opengameart.org/content/mining-pick']);
  assert.match(pick.notes, /cut into single blows and mixed to mono/);
  assert.deepEqual(files['audio/crickets.mp3'].credits[0].authors, ['Wolfgang_']);
  assert.equal(files['audio/crickets.mp3'].credits[0].notes, 'used unchanged');
  const birds = files['audio/birds.mp3'].credits[0];
  assert.deepEqual(birds.usedUnder, ['CC0']);
  assert.deepEqual(birds.sources, ['tools/asset-pipeline/audio/birds-isaiah658.ogg']);
  assert.equal(birds.notes, 'converted from Ogg Vorbis to MP3 at 160 kbit/s, otherwise unchanged');
  for (const n of [1, 2]) {
    const hammer = files[`audio/hammer.${n}.wav`].credits[0];
    assert.equal(hammer.title, '100 CC0 metal and wood SFX');
    assert.deepEqual(hammer.authors, ['rubberduck']);
    assert.deepEqual(hammer.usedUnder, ['CC0']);
    assert.deepEqual(hammer.urls, ['https://opengameart.org/content/100-cc0-metal-and-wood-sfx']);
    assert.equal(hammer.notes, 'converted from Ogg Vorbis to 16 bit PCM WAV at the source rate, otherwise unchanged');
  }
  const lines = soundCredits(files).join('\n');
  assert.match(lines, /`audio\/pick\.1\.wav`, `audio\/pick\.2\.wav`, `audio\/pick\.3\.wav`: "Mining Pick" by spookymodem, https:\/\/opengameart\.org\/content\/mining-pick, licensed under CC-BY 3\.0 \(https:\/\/creativecommons\.org\/licenses\/by\/3\.0\/\)\. Changes: cut into single blows/);
  assert.match(lines, /`audio\/hammer\.1\.wav`, `audio\/hammer\.2\.wav`: "100 CC0 metal and wood SFX" by rubberduck, https:\/\/opengameart\.org\/content\/100-cc0-metal-and-wood-sfx, licensed under CC0.*Changes: converted from Ogg Vorbis to 16 bit PCM WAV/);
  assert.match(lines, /"Ambient Bird Sounds" by isaiah658.*Changes: converted from Ogg Vorbis to MP3 at 160 kbit\/s/);
  assert.match(lines, /"Crickets Ambient Noise - loopable" by Wolfgang_/);
});

test('refuses a recording without an allowed licence or an author', () => {
  const source = { file: 'x.wav', title: 'x', author: 'someone', licence: 'CC-BY-SA 3.0', url: 'https://example.org/x' };
  assert.throws(() => audioCredit(source, 'used unchanged'), /not allowed/);
  assert.throws(() => audioCredit({ ...source, licence: 'CC0', author: ' ' }, 'used unchanged'), /author/);
});

test('the checker takes sounds as sounds: listed as audio, not empty, credited', () => {
  assert.ok(isAudioFile('audio/birds.mp3') && isAudioFile('audio/hammer.1.wav') && isAudioFile('audio/pick.1.wav'));
  assert.ok(!isAudioFile('world/features/tree.png') && !isAudioFile('audio/birds.ogg'));
  assert.deepEqual(audioErrors('audio/pick.1.wav', { kind: 'audio' }, 62000), []);
  assert.match(audioErrors('audio/pick.1.wav', { kind: 'audio' }, 0).join(), /empty/);
  assert.match(audioErrors('audio/pick.1.wav', { kind: 'prop' }, 10).join(), /expected "audio"/);
  const credit = { authors: ['isaiah658'], licensesOffered: ['CC0'], usedUnder: ['CC0'], urls: ['https://opengameart.org/content/ambient-bird-sounds'] };
  assert.deepEqual(creditErrors('audio/birds.mp3', [credit], allowed), []);
  assert.match(creditErrors('audio/birds.mp3', [{ ...credit, authors: [] }], allowed).join(), /without author/);
  assert.match(creditErrors('audio/birds.mp3', [{ ...credit, usedUnder: ['CC-BY-SA 3.0'] }], allowed).join(), /not in the allowed list/);
  assert.match(creditErrors('audio/birds.mp3', [], allowed).join(), /no credits/);
});
