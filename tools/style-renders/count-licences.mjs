// Count generator parts by licence class, per category and per body type.
//
// usage: node count-licences.mjs <lpc-generator dir> [--json out.json]
//    or  LPC_GENERATOR=<dir> node count-licences.mjs
//
// A part (one sheet definition) can carry several credit entries, one per
// file folder, each listing licence OPTIONS (any one may be chosen). For each
// body type the part supports, we find the credit whose `file` is the longest
// prefix of that body type's layer paths, and classify:
//   attribution  - options include CC0, OGA-BY or CC-BY (not -SA)
//   sa-only      - options are only CC-BY-SA and/or GPL
// A part counts as "attribution" for a body type only if every layer it
// draws for that body type is attribution-licensable.
import fs from 'node:fs';
import path from 'node:path';
import { classifyLicence, partLicenceForBody, BODY_TYPES } from './lib/generator.mjs';

const root = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : process.env.LPC_GENERATOR;
if (!root) {
  console.error('usage: node count-licences.mjs <lpc-generator dir>');
  process.exit(1);
}
const defsDir = path.join(root, 'sheet_definitions');

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.json') && !e.name.startsWith('meta_')) out.push(p);
  }
  return out;
}

const files = walk(defsDir);
const licenceStrings = new Map();
const table = {}; // category -> { total, perBody: {body: {attr, sa, none}} , anyAttr, allAttr }
const rows = [];
for (const f of files) {
  const def = JSON.parse(fs.readFileSync(f, 'utf8'));
  const rel = path.relative(defsDir, f).replace(/\\/g, '/');
  const category = rel.split('/')[0];
  for (const c of def.credits || [])
    for (const l of c.licenses || []) licenceStrings.set(l, classifyLicence(l));
  const t = (table[category] ??= { total: 0, anyAttr: 0, saOnly: 0, perBody: {} });
  t.total++;
  const per = {};
  for (const b of BODY_TYPES) per[b] = partLicenceForBody(def, b);
  const supported = BODY_TYPES.filter((b) => per[b] !== 'unsupported');
  const anyAttr = supported.some((b) => per[b] === 'attribution');
  if (anyAttr) t.anyAttr++;
  else if (supported.length) t.saOnly++;
  for (const b of BODY_TYPES) {
    const pb = (t.perBody[b] ??= { attribution: 0, 'sa-only': 0 });
    if (per[b] === 'attribution') pb.attribution++;
    else if (per[b] === 'sa-only') pb['sa-only']++;
  }
  rows.push({ file: rel, name: def.name, animations: def.animations || [], ...per });
}

const pad = (s, n) => String(s).padEnd(n);
console.log('Licence strings seen and how they were classified:');
for (const [l, c] of [...licenceStrings].sort()) console.log(`  ${pad(JSON.stringify(l), 22)} -> ${c}`);
console.log();
console.log('Parts (sheet definitions) per category.');
console.log('"attr" = usable under CC0/OGA-BY/CC-BY for that body; "sa" = only CC-BY-SA/GPL for that body; blank body = not drawn for that body.');
console.log();
const head = pad('category', 12) + pad('parts', 7) + pad('anyAttr', 9) + pad('saOnly', 8) +
  BODY_TYPES.map((b) => pad(b + ' attr/sa', 17)).join('');
console.log(head);
const tot = { total: 0, anyAttr: 0, saOnly: 0, perBody: {} };
for (const [cat, t] of Object.entries(table).sort()) {
  console.log(pad(cat, 12) + pad(t.total, 7) + pad(t.anyAttr, 9) + pad(t.saOnly, 8) +
    BODY_TYPES.map((b) => pad(`${t.perBody[b].attribution}/${t.perBody[b]['sa-only']}`, 17)).join(''));
  tot.total += t.total; tot.anyAttr += t.anyAttr; tot.saOnly += t.saOnly;
  for (const b of BODY_TYPES) {
    const pb = (tot.perBody[b] ??= { attribution: 0, 'sa-only': 0 });
    pb.attribution += t.perBody[b].attribution;
    pb['sa-only'] += t.perBody[b]['sa-only'];
  }
}
console.log(pad('TOTAL', 12) + pad(tot.total, 7) + pad(tot.anyAttr, 9) + pad(tot.saOnly, 8) +
  BODY_TYPES.map((b) => pad(`${tot.perBody[b].attribution}/${tot.perBody[b]['sa-only']}`, 17)).join(''));

// Tool animations per body type (question 2).
console.log();
console.log('Tool parts: body types each tool layer is drawn for, and the animations it lists.');
for (const r of rows.filter((r) => r.file.startsWith('tools/')))
  console.log(`  ${pad(r.name, 16)} ${pad(r.animations.join(','), 30)} ` +
    BODY_TYPES.map((b) => `${b}:${r[b] === 'unsupported' ? '-' : r[b]}`).join(' '));

const jsonOut = process.argv.indexOf('--json');
if (jsonOut > 0) {
  fs.writeFileSync(process.argv[jsonOut + 1], JSON.stringify({ table, rows }, null, 1));
  console.log(`\nwrote ${process.argv[jsonOut + 1]}`);
}
