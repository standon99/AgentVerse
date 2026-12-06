// Dev helper: list generator parts usable for adult male/female bodies under
// attribution-only licences, and which of the game's base animations exist.
// usage: node survey.mjs <lpc-generator dir> [category-prefix ...]
import fs from 'node:fs';
import path from 'node:path';
import { partLicenceForBody } from './lib/generator.mjs';

const root = process.argv[2];
const prefixes = process.argv.slice(3);
const BASES = ['idle', 'walk', 'sit', 'jump', 'emote', 'thrust', 'slash'];
const defsDir = path.join(root, 'sheet_definitions');
function walk(d) {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.json') && !e.name.startsWith('meta_') ? [path.join(d, e.name)] : []);
}
for (const f of walk(defsDir)) {
  const rel = path.relative(defsDir, f).replace(/\\/g, '/');
  if (prefixes.length && !prefixes.some((p) => rel.startsWith(p))) continue;
  const def = JSON.parse(fs.readFileSync(f, 'utf8'));
  const out = [];
  for (const body of ['male', 'female']) {
    const lic = partLicenceForBody(def, body);
    if (lic !== 'attribution') { out.push(`${body}:${lic}`); continue; }
    const layers = Object.keys(def).filter((k) => /^layer_\d+$/.test(k)).map((k) => def[k]).filter((l) => l[body] && !l.custom_animation);
    const variant = def.variants?.[0];
    const have = BASES.filter((a) => layers.every((l) => fs.existsSync(path.join(root, 'spritesheets', l[body] + a + (def.recolors ? '' : `/${variant}`) + '.png'))));
    out.push(`${body}:${have.length === BASES.length ? 'ALL' : have.join(',')}`);
  }
  console.log(`${rel.padEnd(62)} ${(def.recolors ? 'R' : 'V').padEnd(2)} ${out.join('  ')}  "${def.name}"`);
}
