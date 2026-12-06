import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img, load } from './lib/img.mjs';
import { drawText, textWidth } from './lib/font.mjs';
import { animationFrame, animationRect } from './runtime/building-animations.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const assets = path.join(root, 'assets');
const { buildings } = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'), 'utf8'));
const img = (file) => load(path.join(assets, file));
const ink = [40, 32, 38, 255];
const bg = [226, 218, 200];
const gap = 6;
const heading = 12;
const label = (id) => id.replaceAll('_', ' ');

function drawFrame(dst, animation, index, x, y) {
  const { sx, sy, w, h } = animationRect(animation, index);
  dst.draw(img(animation.file), sx, sy, w, h, x, y);
}

function panel(id) {
  const { file, animations } = buildings[id];
  const base = img(file);
  const left = Math.min(0, ...animations.map((a) => a.offset[0]));
  const top = Math.min(0, ...animations.map((a) => a.offset[1]));
  const right = Math.max(base.w, ...animations.map((a) => a.offset[0] + a.frameSize[0]));
  const bottom = Math.max(base.h, ...animations.map((a) => a.offset[1] + a.frameSize[1]));
  const stripsX = right - left + gap;
  const stripsW = Math.max(...animations.map((a) => Math.max(
    textWidth(label(a.id)), a.frames * (a.frameSize[0] + gap) - gap,
  )));
  const stripsH = animations.reduce((h, a) => h + heading + a.frameSize[1] + heading, 0);
  const title = `${label(id)} - frame 0`;
  const result = new Img(Math.max(textWidth(title), stripsX + stripsW), heading + Math.max(bottom - top, stripsH)).fill(...bg);
  drawText(result, title, 0, 0, ink);
  result.drawAll(base, -left, heading - top);
  let y = heading;
  for (const a of animations) {
    drawFrame(result, a, animationFrame(a, 0), a.offset[0] - left, heading + a.offset[1] - top);
    drawText(result, label(a.id), stripsX, y, ink);
    y += heading;
    for (let i = 0; i < a.frames; i++) {
      const x = stripsX + i * (a.frameSize[0] + gap);
      result.fillRect(x, y, ...a.frameSize, 196, 186, 168);
      drawFrame(result, a, i, x, y);
      drawText(result, String(i), x, y + a.frameSize[1] + 2, ink);
    }
    y += a.frameSize[1] + heading;
  }
  return result;
}

const rows = [['town_hall', 'watchtower'], ['stone_keep', 'tavern'], ['workshop']]
  .map((ids) => ids.map(panel));
const widths = rows.map((row) => gap + row.reduce((w, p) => w + p.w + gap, 0));
const heights = rows.map((row) => Math.max(...row.map((p) => p.h)) + gap);
const sheet = new Img(Math.max(...widths), gap + heights.reduce((h, n) => h + n, 0)).fill(...bg);
let y = gap;
for (const [i, row] of rows.entries()) {
  let x = gap;
  for (const p of row) {
    sheet.drawAll(p, x, y);
    x += p.w + gap;
  }
  y += heights[i];
}
sheet.scale(4).save(path.join(root, 'art-renders', 'flutter-smoke.png'));
