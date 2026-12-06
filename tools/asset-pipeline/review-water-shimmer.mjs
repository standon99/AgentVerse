import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drawText } from './lib/font.mjs';
import { Img } from './lib/img.mjs';
import { colourCounts } from './lib/pixel.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const assets = path.join(root, 'assets');
const manifest = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'), 'utf8'));
const terrain = Img.load(path.join(assets, manifest.terrain.sheet));
const [[waterX, waterY]] = manifest.terrain.sets.deep_water.fills;
const tileSize = manifest.tileSize;
const [{ rgb: water }] = colourCounts([{ img: terrain, x: waterX * tileSize, y: waterY * tileSize, w: tileSize, h: tileSize }]);

const scale = 8;
const panelWidth = 176;
const rowHeight = 100;
const review = new Img(panelWidth * 6 + 16, rowHeight * 2).fill(...water);
const ink = [245, 245, 245];
for (const [row, id] of ['water_glint', 'water_wave'].entries()) {
  const { file, frameSize: [width, height], frames, frameMs } = manifest.effects[id];
  const strip = Img.load(path.join(assets, file));
  const top = row * rowHeight;
  drawText(review, `${id.replace('_', ' ')} / ${frameMs} ms per frame`, 12, top + 8, ink, { scale: 2 });
  for (let index = 0; index < frames; index++) {
    const left = index * panelWidth + 12;
    drawText(review, `frame ${index + 1}`, left, top + 31, ink);
    review.drawAll(strip.crop(index * width, 0, width, height).scale(scale), left + (160 - width * scale) / 2, top + 46);
  }
}

review.save(path.join(root, 'art-renders/water-shimmer.png'));
