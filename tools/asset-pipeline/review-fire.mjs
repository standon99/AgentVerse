import fs from 'node:fs';
import path from 'node:path';
import { Img } from './lib/img.mjs';
import { drawText } from './lib/font.mjs';
import { animationRect } from './runtime/building-animations.mjs';
import { composeFrame } from './runtime/compose.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const assets = path.join(root, 'assets');
const manifest = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'), 'utf8'));
const load = (file) => Img.load(path.join(assets, file));
const [grassX, grassY] = manifest.terrain.sets.grass.fills[1];
const grass = load(manifest.terrain.sheet).crop(grassX * 32, grassY * 32, 32, 32);
const text = [234, 221, 198, 255];

function panel(width, height, night = false) {
  const image = new Img(width, height);
  for (let y = 0; y < height; y += 32) for (let x = 0; x < width; x += 32) image.drawAll(grass, x, y);
  if (night) image.fillRect(0, 0, width, height, 20, 22, 63, 153);
  return image;
}

function warmGlow(image, cx, cy, rx, ry, strength) {
  for (let y = Math.max(0, cy - ry); y < Math.min(image.h, cy + ry); y++) {
    for (let x = Math.max(0, cx - rx); x < Math.min(image.w, cx + rx); x++) {
      const radius = Math.hypot((x - cx) / rx, (y - cy) / ry);
      const alpha = radius < 0.16 ? 76 : radius < 0.3 ? 56 : radius < 0.5 ? 38 : radius < 0.75 ? 22 : radius < 1 ? 11 : 0;
      const colour = image.get(x, y);
      image.set(x, y, ...colour.slice(0, 3).map((value, index) => Math.min(255, value + Math.round([1, 0.54, 0.18][index] * alpha * strength))));
    }
  }
}

function overlay(image, strip, animation, index, left, top) {
  const { sx, sy, w, h } = animationRect(animation, index);
  image.draw(strip, sx, sy, w, h, left + animation.offset[0], top + animation.offset[1]);
}

const campfire = manifest.props.campfire;
const [flame, smoke] = campfire.animations;
const cold = load(campfire.file);
const flameStrip = load(flame.file);
const smokeStrip = load(smoke.file);
const workshop = manifest.buildings.workshop;
const forge = workshop.animations.find(({ id }) => id === 'forge_fire');
const oldForge = Img.load(path.join(import.meta.dirname, 'review-fixtures/forge-fire-old.png'));
const newForge = load(forge.file);
const building = load(workshop.file);
const bench = load(manifest.props.bench.file);

function sitter(name) {
  const look = manifest.presets[name].look;
  const frame = composeFrame(manifest, { ...look, parts: look.parts.filter(({ part }) => !part.includes('shadow')) }, 'sit', 's', 2, (file) => {
    const image = load(file);
    return { width: image.w, height: image.h, data: image.data };
  });
  return { ...frame, image: new Img(frame.width, frame.height, Buffer.from(frame.data)) };
}

const sections = [];
function row(label, images, scale) {
  const width = images.reduce((sum, image) => sum + image.w * scale + 8, 8);
  const height = Math.max(...images.map((image) => image.h)) * scale + 28;
  const section = new Img(width, height).fill(37, 32, 39);
  drawText(section, label, 8, 7, text);
  let x = 8;
  for (const image of images) {
    section.drawAll(image.scale(scale), x, 20);
    x += image.w * scale + 8;
  }
  sections.push(section);
}

for (const scale of [4, 8]) for (const night of [false, true]) {
  const images = Array.from({ length: flame.frames + 1 }, (_, index) => {
    const image = panel(40, 52, night);
    if (night && index > 0) {
      warmGlow(image, 20, 41, 31, 17, 0.66 + Math.sin(index * Math.PI / 4) * 0.08);
    }
    image.drawAll(cold, 4, 31);
    if (index > 0) overlay(image, flameStrip, flame, index - 1, 4, 31);
    return image;
  });
  const label = `Campfire ${night ? 'night' : 'day'} ${scale}x`;
  row(`${label} - cold and frames 1-4`, images.slice(0, 5), scale);
  row(`${label} - frames 5-8`, images.slice(5), scale);
}

row('Smoke - frames 1-4', Array.from({ length: smoke.frames }, (_, index) => {
  const image = panel(40, 52, true);
  image.drawAll(cold, 4, 31);
  overlay(image, flameStrip, flame, 0, 4, 31);
  overlay(image, smokeStrip, smoke, index, 4, 31);
  return image;
}), 4);

for (const [label, strip] of [['Old forge', oldForge], ['New forge', newForge]]) {
  const frames = Array.from({ length: forge.frames }, (_, index) => {
    const image = panel(building.w, building.h);
    image.drawAll(building, 0, 0);
    overlay(image, strip, forge, index, 0, 0);
    if (strip === newForge) warmGlow(image, forge.offset[0] + 24, forge.offset[1] + 28, 28, 28, 0.46 + Math.sin(index * Math.PI / 4) * 0.05);
    return image;
  });
  row(`${label} - frames 1-4`, frames.slice(0, 4), 4);
  row(`${label} - frames 5-8`, frames.slice(4), 4);
}

const sitters = [sitter('villager'), sitter('farmer')];
row('Bench - one villager / two villagers', [1, 2].map((count) => {
  const image = panel(80, 70);
  const tileTop = 32;
  image.drawAll(bench, 8, tileTop + 32 - manifest.props.bench.anchor[1]);
  for (const [index, frame] of sitters.slice(0, count).entries()) {
    image.drawAll(frame.image, 24 + index * 32 - frame.width / 2, tileTop + 30 - 61);
  }
  return image;
}), 4);

const review = new Img(Math.max(...sections.map((section) => section.w)), sections.reduce((sum, section) => sum + section.h, 0)).fill(37, 32, 39);
let y = 0;
for (const section of sections) {
  review.drawAll(section, 0, y);
  y += section.h;
}
review.save(path.join(root, 'art-renders/fire.png'));
