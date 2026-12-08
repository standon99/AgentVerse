// What check.mjs requires of one file's credits, and of a sound file. Each returns a list of
// problems, empty when the file passes.
import { isDeepStrictEqual } from 'node:util';
import { normaliseLicence, isProjectCredit, PROJECT_AUTHOR } from '../runtime/licences.mjs';
import { readIco, readIcns } from './icon-containers.mjs';
import { ICO_SIZES, ICNS_SIZES } from './icon-sizes.mjs';

/** The manifest paths with a platform icon container instead of a standalone PNG. */
export const ICON_CONTAINERS = ['app-icon/icon.ico', 'app-icon/icon.icns'];

/** Checks project attribution and the ordered sizes of the PNGs in an icon container. */
export function iconErrors(file, entry, bytes) {
  const errors = [];
  if (entry.kind !== 'app-icon' || entry.origin !== 'project' || entry.credits?.length !== 1 || !isProjectCredit(entry.credits[0])) {
    errors.push(`${file}: expected an app icon with project origin and project credit`);
  }
  if (!bytes.length) return [...errors, `${file}: empty icon file`];
  try {
    const windows = file.endsWith('.ico');
    const actual = windows ? readIco(bytes).map(({ size }) => size) : readIcns(bytes).map(({ size, type }) => [size, type]);
    const expected = windows ? ICO_SIZES.map(([size]) => size) : ICNS_SIZES.map(([size, , , type]) => [size, type]);
    if (!isDeepStrictEqual(actual, expected)) errors.push(`${file}: expected entries ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  } catch (error) {
    errors.push(`${file}: ${error.message}`);
  }
  return errors;
}

export const AUDIO_EXTENSIONS = ['.ogg', '.mp3', '.wav'];
export const isAudioFile = (file) => AUDIO_EXTENSIONS.some((ext) => file.endsWith(ext));

/** Every credit names an author, a source URL and an allowed licence; project art carries exactly the project credit. */
export function creditErrors(file, credits, allowed) {
  const errors = [];
  if (!credits?.length) errors.push(`${file}: no credits`);
  for (const c of credits || []) {
    // project-made art: exactly the project credit (this author, CC0, no URL) and nothing looser
    if (c.projectMade || (c.authors || []).includes(PROJECT_AUTHOR)) {
      if (!isProjectCredit(c)) errors.push(`${file}: project-made credit is not exactly the project credit (author "${PROJECT_AUTHOR}", CC0, no URL)`);
      continue;
    }
    if (!c.authors?.length || c.authors.some((a) => !String(a).trim())) errors.push(`${file}: credit without author (${c.sources?.join(', ')})`);
    if (!c.urls?.length || c.urls.some((u) => !/^https?:\/\//.test(u))) errors.push(`${file}: credit without a source URL (${c.sources?.join(', ')})`);
    if (!c.usedUnder?.length) errors.push(`${file}: credit without a licence`);
    for (const l of c.usedUnder || []) if (!allowed.has(l) || normaliseLicence(l) !== l) errors.push(`${file}: licence "${l}" not in the allowed list`);
    if (!(c.licensesOffered || []).some((l) => normaliseLicence(String(l).replace(/\s*\(.*\)\s*$/, '')))) errors.push(`${file}: none of the offered licences is allowed`);
  }
  return errors;
}

/** A sound is not an image: no size to check, only that it is listed as audio and is not empty. */
export function audioErrors(file, entry, byteLength) {
  const errors = [];
  if (entry.kind !== 'audio') errors.push(`${file}: kind is "${entry.kind}", expected "audio"`);
  if (!(byteLength > 0)) errors.push(`${file}: empty sound file`);
  return errors;
}

/** The files one entry of the manifest's `audio` section names. */
export function audioFilesOf(sound) {
  return sound.files ?? (sound.file ? [sound.file] : []);
}
