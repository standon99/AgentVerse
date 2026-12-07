// Two rows of four frames at 6x, then frames 0 and 4 at 2x and 3x.
import fs from 'node:fs';
import path from 'node:path';
import { Img } from './lib/img.mjs';
import { animationRect } from './runtime/building-animations.mjs';

const root = path.resolve(import.meta.dirname, '..', '..');
const assets = path.join(root, 'assets');
const manifest = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'), 'utf8'));
const load = (file) => Img.load(path.join(assets, file));
const workshop = manifest.buildings.workshop;
const fire = workshop.animations.find(({ id }) => id === 'forge_fire');
const building = load(workshop.file);
const strip = load(fire.file);
const tileSize = manifest.tileSize;
const [grassX, grassY] = manifest.terrain.sets.grass.fills[1];
const grass = load(manifest.terrain.sheet).crop(grassX * tileSize, grassY * tileSize, tileSize, tileSize);
const panel = new Img(128, 160);
for (let y = 0; y < panel.h; y += grass.h) {
  for (let x = 0; x < panel.w; x += grass.w) panel.drawAll(grass, x, y);
}
const left = Math.floor((panel.w - building.w) / 2);
const top = Math.floor((panel.h - building.h) / 2);
panel.drawAll(building, left, top);
function workshopFrame(index) {
  const { sx, sy, w, h } = animationRect(fire, index);
  const frame = panel.clone();
  frame.draw(strip, sx, sy, w, h, left + fire.offset[0], top + fire.offset[1]);
  return frame;
}

const columns = 4;
const gap = 12;
const largeWidth = panel.w * 6;
const largeHeight = panel.h * 6;
const largeRows = Math.ceil(fire.frames / columns);
const gameY = largeRows * (largeHeight + gap);
const stripY = gameY + panel.h * 3 + gap;
const bare = strip.scale(12);
const review = new Img(Math.max(bare.w, columns * (largeWidth + gap) - gap), stripY + bare.h)
  .fill(42, 37, 44);
for (let index = 0; index < fire.frames; index++) {
  review.drawAll(workshopFrame(index).scale(6),
    (index % columns) * (largeWidth + gap),
    Math.floor(index / columns) * (largeHeight + gap));
}
let gameX = 0;
for (const scale of [2, 3]) {
  for (const index of [0, 4]) {
    const frame = workshopFrame(index).scale(scale);
    review.drawAll(frame, gameX, stripY - gap - frame.h);
    gameX += frame.w + gap;
  }
}
review.drawAll(bare, 0, stripY);
review.save(path.join(root, 'art-renders', 'forge-fire.png'));
