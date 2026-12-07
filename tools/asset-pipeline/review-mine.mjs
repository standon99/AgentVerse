import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img, load } from './lib/img.mjs';
import { hexRgb } from './lib/pixel.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const assets = path.join(root, 'assets');
const manifest = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'), 'utf8'));
const buildings = ['mine', 'quarry', 'hut'].map((id) => manifest.buildings[id]);
const gap = 12;
const baseline = gap + Math.max(...buildings.map(({ anchor }) => anchor[1]));
const field = new Img(gap + buildings.reduce((width, { size }) => width + size[0] + gap, 0), baseline + gap);
field.fill(...hexRgb(manifest.customArt.palette.ramps.grass.colours[2]));

let x = gap;
for (const { file, anchor, size } of buildings) {
  field.drawAll(load(path.join(assets, file)), x, baseline - anchor[1]);
  x += size[0] + gap;
}
field.scale(6).save(path.join(root, 'art-renders', 'mine.png'));
