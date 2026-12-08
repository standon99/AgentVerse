// Check assets/ without the art sources. Fails (exit 1) if any image or sound lacks a
// manifest entry, an allowed licence, an author or a source URL; if a sound is empty;
// if the manifest points at a missing file; or if a stray file is present.
// usage: node check.mjs [--assets <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALLOWED_LICENCES } from './runtime/licences.mjs';
import { audioErrors, audioFilesOf, creditErrors, ICON_CONTAINERS, iconErrors, isAudioFile } from './lib/check-files.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const i = process.argv.indexOf('--assets');
const ROOT = path.resolve(i >= 0 ? process.argv[i + 1] : path.join(here, '..', '..', 'assets'));
const errors = [];
const err = (m) => errors.push(m);

function walk(d) {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
}
function pngSize(file) {
  const b = fs.readFileSync(file);
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.readUInt32BE(4) !== 0x0d0a1a0a || b.toString('ascii', 12, 16) !== 'IHDR') return null;
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

if (!fs.existsSync(path.join(ROOT, 'manifest.json'))) {
  console.error(`no manifest.json in ${ROOT}`);
  process.exit(1);
}
const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const allowed = new Set(m.allowedLicences || []);
for (const l of allowed) if (!ALLOWED_LICENCES.includes(l)) err(`manifest allows licence "${l}" which the project does not`);

// 1. every file on disk is known
const onDisk = walk(ROOT).map((f) => path.relative(ROOT, f).replace(/\\/g, '/'));
const dataFiles = new Set(m.customArt?.dataFiles || []);
for (const f of dataFiles) if (!onDisk.includes(f)) err(`customArt.dataFiles: missing ${f}`);
for (const f of onDisk) {
  if (['manifest.json', 'README.md', 'CREDITS.md'].includes(f) || dataFiles.has(f)) continue;
  const sound = isAudioFile(f);
  const icon = ICON_CONTAINERS.includes(f);
  if (!f.endsWith('.png') && !sound && !icon) { err(`unexpected file ${f}`); continue; }
  const e = m.files?.[f];
  if (!e) { err(`${f}: no entry in manifest.files`); continue; }
  if (sound) audioErrors(f, e, fs.statSync(path.join(ROOT, f)).size).forEach(err);
  else if (icon) iconErrors(f, e, fs.readFileSync(path.join(ROOT, f))).forEach(err);
  else if (!pngSize(path.join(ROOT, f))) err(`${f}: not a PNG`);
  creditErrors(f, e.credits, allowed).forEach(err);
}
// 2. every file the manifest names exists
const named = new Set();
const need = (f, where) => { named.add(f); if (!onDisk.includes(f)) err(`${where}: missing file ${f}`); };
for (const f of Object.keys(m.files || {})) need(f, 'manifest.files');
const sheet = m.characters.sheet;
for (const [id, p] of Object.entries(m.parts)) {
  if (!p.authors?.length) err(`part ${id}: no authors`);
  for (const l of p.layers) {
    need(l.file, `part ${id}`);
    const size = onDisk.includes(l.file) ? pngSize(path.join(ROOT, l.file)) : null;
    if (size && !l.custom && (size[0] !== sheet.width || size[1] !== sheet.height)) err(`part ${id}: ${l.file} is ${size}, sheet is ${sheet.width}x${sheet.height}`);
    for (const [base, n] of Object.entries(l.frames)) if (!l.custom && !sheet.animations[base]) err(`part ${id}: unknown base animation ${base}`); else if (!(n > 0)) err(`part ${id}: ${base} has ${n} frames`);
  }
  for (const r of p.recolor) if (!m.characters.materials[r.material]?.ramps[r.base]) err(`part ${id}: no ramp ${r.material}/${r.base}`);
}
for (const [id, p] of Object.entries(m.presets)) for (const e of p.look.parts) if (!m.parts[e.part]) err(`preset ${id}: unknown part ${e.part}`);
need(m.terrain.sheet, 'terrain');
for (const [id, set] of Object.entries(m.terrain.sets)) if (set.sheet) need(set.sheet, `terrain set ${id}`);
for (const [id, e] of Object.entries(m.customArt?.examples || {})) { need(e.file, `customArt example ${id}`); if (!onDisk.includes(e.grid)) err(`customArt example ${id}: missing ${e.grid}`); }
for (const [cid, c] of Object.entries(m.connectors || {})) {
  const ids = JSON.stringify(c.pieces).match(/"[^"]+"/g)?.map((q) => q.slice(1, -1)).filter((v) => m.features[v]) ?? [];
  const named = (function collect(o) { return typeof o === 'string' ? [o] : Object.values(o).flatMap(collect); })(c.pieces);
  for (const id of named) if (!m.features[id]) err(`connector ${cid}: unknown piece ${id}`);
  void ids;
}
for (const [id, ground] of Object.entries(m.terrain.grounds)) {
  for (const file of ground.decals?.files || []) need(file, 'terrain decals');
  for (const layer of ground.detail || []) {
    const where = `terrain.grounds.${id}.detail.${layer.id}`;
    if (!Number.isFinite(layer.perTile) || layer.perTile < 0 || layer.perTile > 1) err(`${where}: perTile must be between 0 and 1`);
    for (const piece of layer.pieces) {
      need(piece.file, where);
      if (!onDisk.includes(piece.file)) continue;
      const size = pngSize(path.join(ROOT, piece.file));
      if (!size || size[0] !== piece.size?.[0] || size[1] !== piece.size?.[1] || piece.size.length !== 2)
        err(`${where}: ${piece.file} is ${size}, expected ${piece.size}`);
    }
  }
}
for (const [k, group] of [['features', m.features], ['buildings', m.buildings], ['props', m.props], ['effects', m.effects]])
  for (const [id, e] of Object.entries(group)) {
    if (e.file) need(e.file, `${k}.${id}`);
    for (const f of Object.values(e.layers || {})) need(f, `${k}.${id}`);
    if (!e.file && !e.layers && !e.effect) err(`${k}.${id}: no file, layers or effect`);
  }
// animals: one sheet per colour variant (rows = directions, columns = every animation's frames) and a shadow strip
const sizeOf = (f) => (onDisk.includes(f) ? pngSize(path.join(ROOT, f)) : null);
for (const [group, entries] of [['features', m.features], ['buildings', m.buildings], ['props', m.props]]) {
  for (const [id, sprite] of Object.entries(entries)) {
    if (!sprite.animations?.length) continue;
    const [baseWidth, baseHeight] = sizeOf(sprite.file) || [];
    const layers = [[0, 0, baseWidth, baseHeight]];
    for (const animation of sprite.animations) {
      const { file, frames, frameMs, frameSize, offset } = animation;
      const where = `${group}.${id}.animations.${animation.id}`;
      need(file, where);
      const [w, h] = frameSize || [];
      const size = sizeOf(file);
      if (![frames, w, h].every((n) => Number.isInteger(n) && n > 0)) err(`${where}: invalid frame count or size`);
      else if (onDisk.includes(file) && (!size || size[0] !== frames * w || size[1] !== h))
        err(`${where}: ${file} is ${size}, expected ${frames} frames of ${w}x${h}`);
      if (!Number.isFinite(frameMs) || frameMs <= 0) err(`${where}: frameMs must be positive`);
      const [x, y] = offset || [];
      // A wisp can touch a flame above the base sprite.
      if (!Number.isInteger(x) || !Number.isInteger(y) ||
        !layers.some(([left, top, width, height]) => x <= left + width && y <= top + height && x + w >= left && y + h >= top))
        err(`${where}: offset must place the frame on or touching the sprite or an earlier layer`);
      else if (group !== 'buildings') layers.push([x, y, w, h]);
    }
  }
}
for (const [id, a] of Object.entries(m.animals || {})) {
  const [fw, fh] = a.frameSize;
  for (const [vid, v] of Object.entries(a.variants || {})) {
    need(v.file, `animals.${id}.${vid}`);
    const s = sizeOf(v.file);
    if (s && (s[0] !== a.columns * fw || s[1] !== a.directions.length * fh)) err(`animals.${id}.${vid}: ${v.file} is ${s}, expected ${a.columns * fw}x${a.directions.length * fh}`);
  }
  need(a.shadow.file, `animals.${id}.shadow`);
  for (const [an, def] of Object.entries(a.animations)) for (const c of def.columns) if (c < 0 || c >= a.columns) err(`animals.${id}.${an}: column ${c} outside the sheet`);
  if (!a.variants?.[a.defaultVariant]) err(`animals.${id}: default variant ${a.defaultVariant} missing`);
}
for (const [id, p] of Object.entries(m.characters.props || {})) need(p.file, `characters.props.${id}`);
// sounds: each names files listed as audio, and every audio file belongs to a sound
const sounds = new Set();
for (const [id, a] of Object.entries(m.audio || {})) {
  if (!audioFilesOf(a).length) err(`audio.${id}: no file or files`);
  for (const f of audioFilesOf(a)) {
    need(f, `audio.${id}`);
    sounds.add(f);
    if (m.files?.[f]?.kind !== 'audio') err(`audio.${id}: ${f} is not listed in manifest.files as audio`);
  }
}
for (const [f, e] of Object.entries(m.files || {})) if (e.kind === 'audio' && !sounds.has(f)) err(`${f}: audio file not used by manifest.audio`);
// animated sprites (the fountain): a horizontal strip of frames
for (const [k, group] of [['features', m.features], ['buildings', m.buildings], ['props', m.props]])
  for (const [id, e] of Object.entries(group)) if (e.frames && e.frameSize && e.file) {
    const s = sizeOf(e.file);
    if (s && (s[0] !== e.frames * e.frameSize[0] || s[1] !== e.frameSize[1])) err(`${k}.${id}: ${e.file} is ${s}, expected ${e.frames} frames of ${e.frameSize}`);
  }
for (const [id, e] of Object.entries(m.effects || {})) {
  const s = sizeOf(e.file);
  if (s && (s[0] !== e.frames * e.frameSize[0] || s[1] !== e.frameSize[1])) err(`effects.${id}: ${e.file} is ${s}, expected ${e.frames} frames of ${e.frameSize}`);
}
for (const f of onDisk) if ((f.endsWith('.png') || isAudioFile(f)) && !named.has(f)) err(`${f}: on disk but not used by the manifest`);

if (errors.length) {
  console.error(`assets check FAILED (${errors.length}):`);
  for (const e of errors.slice(0, 200)) console.error(`  ${e}`);
  process.exit(1);
}
console.log(`assets check passed: ${onDisk.filter((f) => f.endsWith('.png')).length} images, ${onDisk.filter(isAudioFile).length} sounds, ${onDisk.filter((f) => ICON_CONTAINERS.includes(f)).length} icon containers, ${Object.keys(m.parts).length} parts, ${Object.keys(m.presets).length} presets`);
