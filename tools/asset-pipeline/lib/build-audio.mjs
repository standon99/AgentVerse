// The village's recorded sounds: crickets copied as they are, the birds and the two hammer blows turned
// from Ogg Vorbis into MP3 and WAV (iOS cannot decode Vorbis), and the first three blows of the pick
// recording cut into their own short mono files. Credits come from audio/sources.json; every file is
// listed in `files` like third-party art.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normaliseLicence } from '../runtime/licences.mjs';
import { encodeMp3 } from './mp3.mjs';
import { decodeVorbis } from './vorbis.mjs';
import { cutBlows, writeWav, BLOW_SEC, FADE_IN_SEC, FADE_OUT_SEC, PRE_ROLL_SEC } from './wav.mjs';

export const AUDIO_SOURCES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'audio');
export const PICK_BLOWS = 3;
/** The sources entries holding one hammer blow each; they ship as audio/hammer.1.wav and audio/hammer.2.wav. */
export const HAMMER_BLOWS = ['hammer1', 'hammer2'];
export const BIRDS_KBPS = 160;

const ms = (seconds) => `${Math.round(seconds * 1000)} ms`;
const WAV_CHANGES = 'converted from Ogg Vorbis to 16 bit PCM WAV at the source rate, otherwise unchanged';
const MP3_CHANGES = `converted from Ogg Vorbis to MP3 at ${BIRDS_KBPS} kbit/s, otherwise unchanged`;
const PICK_CHANGES = `the first ${PICK_BLOWS} blows, each from ${ms(PRE_ROLL_SEC)} before it lands to ${BLOW_SEC} s after, `
  + `with a ${ms(FADE_IN_SEC)} fade in and a ${ms(FADE_OUT_SEC)} fade out, written as 16 bit PCM at the source rate`;

export function readAudioSources(dir = AUDIO_SOURCES) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'sources.json'), 'utf8'));
}

/** A `credits[]` entry for one recording, in the same shape as third-party art. */
export function audioCredit(source, changes) {
  const licence = normaliseLicence(source.licence);
  if (!licence) throw new Error(`${source.file}: licence "${source.licence}" is not allowed`);
  if (!String(source.author ?? '').trim() || !/^https?:\/\//.test(source.url ?? '')) throw new Error(`${source.file}: needs an author and a source URL`);
  return {
    sources: [`tools/asset-pipeline/audio/${source.file}`],
    title: source.title,
    authors: [source.author],
    licensesOffered: [source.licence],
    usedUnder: [licence],
    urls: [source.url],
    notes: changes,
  };
}

/** Writes `audio/` into `outDir`, records each file in `files` and returns the manifest's `audio` section. */
export async function buildAudio(outDir, files, dir = AUDIO_SOURCES) {
  const sources = readAudioSources(dir);
  fs.mkdirSync(path.join(outDir, 'audio'), { recursive: true });
  const save = (rel, bytes, credit, origin) => {
    fs.writeFileSync(path.join(outDir, rel), bytes);
    files[rel] = { kind: 'audio', origin, credits: [credit] };
    return rel;
  };
  const read = (id) => fs.readFileSync(path.join(dir, sources[id].file));
  const birds = await decodeVorbis(read('birds'));
  const hammers = [];
  for (const id of HAMMER_BLOWS) hammers.push(await decodeVorbis(read(id)));
  const pick = sources.pick;
  const pickCredit = audioCredit(pick, `${pick.note}: ${PICK_CHANGES}`);
  const blows = cutBlows(read('pick'), PICK_BLOWS);
  return {
    birds: {
      file: save('audio/birds.mp3', encodeMp3(birds.channels, birds.rate, BIRDS_KBPS), audioCredit(sources.birds, MP3_CHANGES), 'derived'),
      loop: true,
      note: 'looped at dawn and in the day when clear or cloudy; stereo MP3, a little longer than the recording because the encoder pads it',
    },
    crickets: {
      file: save('audio/crickets.mp3', read('crickets'), audioCredit(sources.crickets, 'used unchanged'), 'source'),
      loop: true,
      note: 'looped at dusk and at night, except in rain or a storm',
    },
    pick: {
      files: blows.map((bytes, i) => save(`audio/pick.${i + 1}.wav`, bytes, pickCredit, 'derived')),
      note: 'one blow each, mono; one is chosen at random (never the same twice in a row) as a pick lands',
    },
    hammer: {
      files: HAMMER_BLOWS.map((id, i) => save(`audio/hammer.${i + 1}.wav`, writeWav(hammers[i].channels, hammers[i].rate), audioCredit(sources[id], WAV_CHANGES), 'derived')),
      note: 'one blow each, stereo WAV starting at the blow with nothing added before it; one is chosen at random (never the same twice in a row) as a hammer lands',
    },
  };
}
