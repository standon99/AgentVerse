// Converts pictures from an image model into masters for the art set: real pixel art on the set's
// grid and palette (see lib/generated.mjs). The masters are small PNGs kept in the repository under
// tools/asset-pipeline/masters/; the build copies them into assets/ and credits them.
//
//   node tools/asset-pipeline/convert-generated.mjs <in> <out> [--block 8] [--outline #2b2511|none]
//                                                   [--sheet 4x2] [--loose]
//
// <in> is one PNG or a folder of them; <out> is a PNG or a folder. A sheet (--sheet columns x rows)
// becomes one master per cell, named <name>.<n>.png. --loose keeps detached parts (a pair of pebbles),
// which sheets always do. The palette is the master palette in assets/manifest.json plus the nature
// colours in lib/generated.mjs, so run the build once before converting.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img } from './lib/img.mjs';
import { NATURE_EXTRA, convertGenerated, sheetCells } from './lib/generated.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return fallback;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
};
const loose = args.includes('--loose');
if (loose) args.splice(args.indexOf('--loose'), 1);
const block = Number(flag('block', '8'));
const outlineArg = flag('outline', '#2b2511');
const sheet = flag('sheet', null);
const [input, output] = args;
if (!input || !output || !Number.isInteger(block) || block < 2) {
  console.error('usage: convert-generated.mjs <in.png|folder> <out.png|folder> [--block 8] [--outline #2b2511|none] [--sheet 4x2] [--loose]');
  process.exit(2);
}

const manifestFile = path.join(HERE, '..', '..', 'assets', 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
const palette = [...manifest.customArt.palette.colours, ...NATURE_EXTRA];
const outline = outlineArg === 'none' ? null : outlineArg;

const inputs = fs.statSync(input).isDirectory() ? fs.readdirSync(input).filter((n) => n.toLowerCase().endsWith('.png')).sort().map((n) => path.join(input, n)) : [input];
const toFolder = inputs.length > 1 || sheet !== null || (fs.existsSync(output) && fs.statSync(output).isDirectory());

for (const file of inputs) {
  const name = path.basename(file, path.extname(file));
  const src = Img.load(file);
  if (sheet !== null) {
    const [columns, rows] = sheet.split('x').map(Number);
    sheetCells(src, columns, rows).forEach((cell, n) => {
      try {
        const made = convertGenerated(cell, { block, palette, outline, single: false });
        made.save(path.join(output, `${name}.${n}.png`));
        console.log(`${name}.${n}: ${made.w}x${made.h}`);
      } catch (error) {
        console.log(`${name}.${n}: skipped (${error.message})`);
      }
    });
    continue;
  }
  const made = convertGenerated(src, { block, palette, outline, single: !loose });
  made.save(toFolder ? path.join(output, `${name}.png`) : output);
  console.log(`${name}: ${made.w}x${made.h}`);
}
