import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img, load } from './lib/img.mjs';
import { hexRgb, trimBox } from './lib/pixel.mjs';
import { animationRect } from './runtime/building-animations.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const assets = path.join(root, 'assets');
const manifest = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'), 'utf8'));
const image = (file) => load(path.join(assets, file));
const buildings = [
  'hut', 'storehouse', 'shop', 'workshop', 'town_hall', 'tavern', 'townhouse',
  'house.brick_small', 'house.brick_large', 'watchtower', 'stone_keep',
].map((id) => {
  const building = manifest.buildings[id];
  const sprite = image(building.file);
  const [, top, , height] = trimBox(sprite);
  // Align the visible foot, with the town hall steps hanging below the wall.
  const foot = id === 'town_hall' ? building.anchor[1] : top + height;
  return { ...building, sprite, foot };
});

const gap = 12;
const baseline = gap + Math.max(...buildings.map(({ foot, animations = [] }) =>
  foot - Math.min(0, ...animations.map(({ offset }) => offset[1]))));
const below = Math.max(...buildings.map(({ foot, size, animations = [] }) =>
  Math.max(size[1], ...animations.map(({ offset, frameSize }) => offset[1] + frameSize[1])) - foot));
const width = gap + buildings.reduce((total, { size }) => total + size[0] + gap, 0);
const field = new Img(width, baseline + below + gap);
field.fill(...hexRgb(manifest.customArt.palette.ramps.grass.colours[2]));

let left = gap;
for (const building of buildings) {
  const top = baseline - building.foot;
  field.drawAll(building.sprite, left, top);
  for (const animation of building.animations ?? []) {
    const { sx, sy, w, h } = animationRect(animation, 0);
    const [x, y] = animation.offset;
    field.draw(image(animation.file), sx, sy, w, h, left + x, top + y);
  }
  left += building.size[0] + gap;
}

field.scale(3).save(path.join(root, 'art-renders', 'viewpoint-review.png'));
