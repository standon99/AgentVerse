import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ALLOWED_LICENCES } from '../runtime/licences.mjs';
import { AUDIO_SOURCES, audioCredit, buildAudio } from './build-audio.mjs';
import { audioErrors, audioFilesOf, creditErrors, isAudioFile } from './check-files.mjs';
import { soundCredits } from './credits.mjs';
import { readWav } from './wav.mjs';

const allowed = new Set(ALLOWED_LICENCES);

function built() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'agentverse-audio-'));
  const files = {};
  try {
    const audio = buildAudio(out, files);
    const bytes = Object.fromEntries(Object.keys(files).map((f) => [f, fs.readFileSync(path.join(out, f))]));
    return { audio, files, bytes };
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}

test('ships birds, crickets and two hammer blows unchanged and three mono pick blows', () => {
  const { audio, files, bytes } = built();
  assert.deepEqual(audioFilesOf(audio.birds), ['audio/birds.ogg']);
  assert.deepEqual(audioFilesOf(audio.crickets), ['audio/crickets.mp3']);
  assert.deepEqual(audioFilesOf(audio.pick), ['audio/pick.1.wav', 'audio/pick.2.wav', 'audio/pick.3.wav']);
  assert.deepEqual(audioFilesOf(audio.hammer), ['audio/hammer.1.ogg', 'audio/hammer.2.ogg']);
  assert.deepEqual(Object.keys(files).sort(), ['audio/birds.ogg', 'audio/crickets.mp3', 'audio/hammer.1.ogg', 'audio/hammer.2.ogg', 'audio/pick.1.wav', 'audio/pick.2.wav', 'audio/pick.3.wav']);
  assert.ok(bytes['audio/hammer.1.ogg'].equals(fs.readFileSync(path.join(AUDIO_SOURCES, 'hammer-wood-1-rubberduck.ogg'))));
  assert.ok(bytes['audio/hammer.2.ogg'].equals(fs.readFileSync(path.join(AUDIO_SOURCES, 'hammer-wood-2-rubberduck.ogg'))));
  assert.ok(bytes['audio/birds.ogg'].equals(fs.readFileSync(path.join(AUDIO_SOURCES, 'birds-isaiah658.ogg'))));
  assert.ok(bytes['audio/crickets.mp3'].equals(fs.readFileSync(path.join(AUDIO_SOURCES, 'crickets-wolfgang.mp3'))));
  for (const n of [1, 2, 3]) {
    const { rate, channels } = readWav(bytes[`audio/pick.${n}.wav`]);
    assert.equal(rate, 44100);
    assert.equal(channels.length, 1);
    assert.ok(channels[0].length <= Math.round(0.71 * 44100));
  }
  assert.deepEqual(built().bytes, bytes, 'a second build writes the same bytes');
});

test('credits each sound like third-party art, with the CC-BY attribution for the pick', () => {
  const { files } = built();
  for (const [f, e] of Object.entries(files)) {
    assert.equal(e.kind, 'audio');
    assert.deepEqual(creditErrors(f, e.credits, allowed), []);
  }
  assert.equal(files['audio/birds.ogg'].origin, 'source');
  assert.equal(files['audio/pick.1.wav'].origin, 'derived');
  const pick = files['audio/pick.2.wav'].credits[0];
  assert.deepEqual(pick.authors, ['spookymodem']);
  assert.deepEqual(pick.usedUnder, ['CC-BY 3.0']);
  assert.deepEqual(pick.urls, ['https://opengameart.org/content/mining-pick']);
  assert.match(pick.notes, /cut into single blows and mixed to mono/);
  assert.deepEqual(files['audio/crickets.mp3'].credits[0].authors, ['Wolfgang_']);
  assert.deepEqual(files['audio/birds.ogg'].credits[0].usedUnder, ['CC0']);
  for (const n of [1, 2]) {
    assert.equal(files[`audio/hammer.${n}.ogg`].origin, 'source');
    const hammer = files[`audio/hammer.${n}.ogg`].credits[0];
    assert.equal(hammer.title, '100 CC0 metal and wood SFX');
    assert.deepEqual(hammer.authors, ['rubberduck']);
    assert.deepEqual(hammer.usedUnder, ['CC0']);
    assert.deepEqual(hammer.urls, ['https://opengameart.org/content/100-cc0-metal-and-wood-sfx']);
    assert.equal(hammer.notes, 'used unchanged');
  }
  const lines = soundCredits(files).join('\n');
  assert.match(lines, /`audio\/pick\.1\.wav`, `audio\/pick\.2\.wav`, `audio\/pick\.3\.wav`: "Mining Pick" by spookymodem, https:\/\/opengameart\.org\/content\/mining-pick, licensed under CC-BY 3\.0 \(https:\/\/creativecommons\.org\/licenses\/by\/3\.0\/\)\. Changes: cut into single blows/);
  assert.match(lines, /`audio\/hammer\.1\.ogg`, `audio\/hammer\.2\.ogg`: "100 CC0 metal and wood SFX" by rubberduck, https:\/\/opengameart\.org\/content\/100-cc0-metal-and-wood-sfx, licensed under CC0/);
  assert.match(lines, /"Ambient Bird Sounds" by isaiah658/);
  assert.match(lines, /"Crickets Ambient Noise - loopable" by Wolfgang_/);
});

test('refuses a recording without an allowed licence or an author', () => {
  const source = { file: 'x.wav', title: 'x', author: 'someone', licence: 'CC-BY-SA 3.0', url: 'https://example.org/x' };
  assert.throws(() => audioCredit(source, 'used unchanged'), /not allowed/);
  assert.throws(() => audioCredit({ ...source, licence: 'CC0', author: ' ' }, 'used unchanged'), /author/);
});

test('the checker takes sounds as sounds: listed as audio, not empty, credited', () => {
  assert.ok(isAudioFile('audio/birds.ogg') && isAudioFile('audio/crickets.mp3') && isAudioFile('audio/pick.1.wav'));
  assert.ok(!isAudioFile('world/features/tree.png'));
  assert.deepEqual(audioErrors('audio/pick.1.wav', { kind: 'audio' }, 62000), []);
  assert.match(audioErrors('audio/pick.1.wav', { kind: 'audio' }, 0).join(), /empty/);
  assert.match(audioErrors('audio/pick.1.wav', { kind: 'prop' }, 10).join(), /expected "audio"/);
  const credit = { authors: ['isaiah658'], licensesOffered: ['CC0'], usedUnder: ['CC0'], urls: ['https://opengameart.org/content/ambient-bird-sounds'] };
  assert.deepEqual(creditErrors('audio/birds.ogg', [credit], allowed), []);
  assert.match(creditErrors('audio/birds.ogg', [{ ...credit, authors: [] }], allowed).join(), /without author/);
  assert.match(creditErrors('audio/birds.ogg', [{ ...credit, usedUnder: ['CC-BY-SA 3.0'] }], allowed).join(), /not in the allowed list/);
  assert.match(creditErrors('audio/birds.ogg', [], allowed).join(), /no credits/);
});
