// The village's recorded sounds: birds and crickets copied as they are, and the first three
// blows of the pick recording cut into their own short mono files. Credits come from
// audio/sources.json; every file is listed in `files` like third-party art.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normaliseLicence } from '../runtime/licences.mjs';
import { cutBlows, BLOW_SEC, FADE_IN_SEC, FADE_OUT_SEC, PRE_ROLL_SEC } from './wav.mjs';

export const AUDIO_SOURCES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'audio');
export const PICK_BLOWS = 3;

const ms = (seconds) => `${Math.round(seconds * 1000)} ms`;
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
export function buildAudio(outDir, files, dir = AUDIO_SOURCES) {
  const sources = readAudioSources(dir);
  fs.mkdirSync(path.join(outDir, 'audio'), { recursive: true });
  const save = (rel, bytes, credit, origin) => {
    fs.writeFileSync(path.join(outDir, rel), bytes);
    files[rel] = { kind: 'audio', origin, credits: [credit] };
    return rel;
  };
  const copy = (id, note) => {
    const source = sources[id];
    const rel = `audio/${id}${path.extname(source.file)}`;
    save(rel, fs.readFileSync(path.join(dir, source.file)), audioCredit(source, 'used unchanged'), 'source');
    return { file: rel, loop: true, note };
  };
  const pick = sources.pick;
  const pickCredit = audioCredit(pick, `${pick.note}: ${PICK_CHANGES}`);
  const blows = cutBlows(fs.readFileSync(path.join(dir, pick.file)), PICK_BLOWS);
  return {
    birds: copy('birds', 'looped at dawn and in the day when clear or cloudy'),
    crickets: copy('crickets', 'looped at dusk and at night, except in rain or a storm'),
    pick: {
      files: blows.map((bytes, i) => save(`audio/pick.${i + 1}.wav`, bytes, pickCredit, 'derived')),
      note: 'one blow each, mono; one is chosen at random (never the same twice in a row) as a pick lands',
    },
  };
}
