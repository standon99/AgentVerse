import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img, load } from './lib/img.mjs';
import { hexRgb } from './lib/pixel.mjs';
import { contentBox } from './lib/generated.mjs';
import { composeFrame } from './runtime/compose.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const assets = path.join(root, 'assets');
const renders = path.join(root, 'art-renders');
const manifest = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'), 'utf8'));
const asset = (file) => load(path.join(assets, file));
const building = ({ file, anchor }) => ({ image: asset(file), ground: anchor[1] });

const frame = composeFrame(manifest, manifest.presets.villager.look, 'idle', 's', 0, (file) => {
  const image = asset(file);
  return { width: image.w, height: image.h, data: image.data };
});
const body = new Img(frame.width, frame.height, Buffer.from(frame.data));
const box = contentBox(body);
const villager = body.crop(box.x, box.y, box.w, box.h);
const oldMine = load(new URL('./review-fixtures/mine-old.png', import.meta.url));
const pieces = [
  building(manifest.buildings.mine),
  { image: villager, ground: villager.h },
  { image: oldMine, ground: oldMine.h },
  building(manifest.buildings.hut),
];
const gap = 12;
const baseline = gap + Math.max(...pieces.map(({ ground }) => ground));
const field = new Img(gap + pieces.reduce((width, { image }) => width + image.w + gap, 0), baseline + gap);
field.fill(...hexRgb(manifest.customArt.palette.ramps.grass.colours[2]));

let x = gap;
for (const { image, ground } of pieces) {
  field.drawAll(image, x, baseline - ground);
  x += image.w + gap;
}
field.scale(6).save(path.join(renders, 'mine.png'));
