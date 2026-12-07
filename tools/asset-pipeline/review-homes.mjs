import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img, load } from './lib/img.mjs';
import { drawText } from './lib/font.mjs';
import { hexRgb } from './lib/pixel.mjs';
import { animationRect } from './runtime/building-animations.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const assets = path.join(root, 'assets');
const manifest = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'), 'utf8'));
const palette = manifest.customArt.palette.ramps;
const grass = hexRgb(palette.grass.colours[2]);
const grid = hexRgb(palette.grass.colours[3]);
const doorstep = hexRgb(palette.sand.colours[1]);
const label = hexRgb(palette.highlight.colours[1]);
const oldHut = {
  anchor: [20, 99], footprintSize: [2, 2], entrance: [[0, 1], [1, 1]],
  sprite: Img.load(new URL('./review-fixtures/old-hut.png', import.meta.url)),
};
const ids = ['Old hut', 'hut', 'cottage', 'house', 'courtyard_house', 'townhouse', 'tavern', 'shop'];
const buildings = ids.map((id) => {
  if (id === 'Old hut') return oldHut;
  const building = manifest.buildings[id];
  return { ...building, sprite: load(path.join(assets, building.file)) };
});
const gap = 14;
const baseline = gap + Math.max(...buildings.map(({ anchor, animations = [] }) =>
  anchor[1] - Math.min(0, ...animations.map(({ offset }) => offset[1]))));
const width = gap + buildings.reduce((sum, { sprite }) => sum + sprite.w + gap, 0);
const row = new Img(width, baseline + 48).fill(...grass);
let left = gap;
for (const [index, building] of buildings.entries()) {
  const { anchor, footprintSize, sprite, entrance = [], animations = [] } = building;
  const x = left + anchor[0] - 16, y = baseline - footprintSize[1] * 32;
  for (let column = 0; column <= footprintSize[0]; column++) {
    row.fillRect(x + column * 32, y, 1, baseline - y, ...grid);
  }
  for (let depth = 0; depth <= footprintSize[1]; depth++) {
    row.fillRect(x, y + depth * 32, footprintSize[0] * 32 + 1, 1, ...grid);
  }
  const frontWidth = footprintSize[0] * 32;
  for (let offset = 0; offset < frontWidth; offset += 4) {
    row.fillRect(x + offset, baseline + 32, 2, 1, ...grid);
  }
  for (const [column] of entrance) {
    row.fillRect(x + column * 32 + 2, baseline + 4, 28, 2, ...doorstep);
  }
  row.drawAll(sprite, left, baseline - anchor[1]);
  for (let depth = 0; depth <= footprintSize[1]; depth++) {
    const line = y + depth * 32;
    row.fillRect(left - 5, line, 4, 1, ...grid);
    row.fillRect(left + sprite.w + 1, line, 4, 1, ...grid);
  }
  for (const animation of animations) {
    const { sx, sy, w, h } = animationRect(animation, 0);
    const [dx, dy] = animation.offset;
    row.draw(load(path.join(assets, animation.file)), sx, sy, w, h, left + dx, baseline - anchor[1] + dy);
  }
  drawText(row, ids[index].replaceAll('_', ' '), left, baseline + 37, label);
  left += sprite.w + gap;
}
const sheet = new Img(width * 4, row.h * 6 + 20).fill(...grass);
sheet.drawAll(row.scale(2), width, 0);
sheet.drawAll(row.scale(4), 0, row.h * 2 + 20);
drawText(sheet, '2x', width + 10, 12, label, { scale: 2 });
drawText(sheet, '4x', 12, row.h * 2 + 29, label, { scale: 2 });
sheet.save(path.join(root, 'art-renders', 'homes.png'));
