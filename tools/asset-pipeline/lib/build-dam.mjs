import path from 'node:path';
import { Img } from './img.mjs';
import { hexRgb } from './pixel.mjs';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';

const PIECES = ['middle', 'start', 'end', 'lone', 'spillway'];

// Stone slabs with staggered joints and a thin lit edge on each slab.
function paving(img, stone, x, y, width, height) {
  for (let dy = 0; dy < height; dy++) {
    const course = Math.floor(dy / 8);
    for (let dx = 0; dx < width; dx++) {
      const joint = (dx + course % 2 * 4) % 8;
      const shade = dy % 8 === 7 || joint === 7 ? 1 : dy % 8 === 0 || joint === 0 ? 4 : 3;
      img.set(x + dx, y + dy, ...stone[shade]);
    }
  }
}

function row(img, { ink, stone, water, foam }, piece, frame) {
  const left = piece === 'start' ? 6 : piece === 'lone' ? 3 : 0;
  const right = piece === 'end' ? 26 : piece === 'lone' ? 29 : 32;
  const width = right - left;
  img.fillRect(left, 4, width, 31, ...ink);
  paving(img, stone, left, 5, width, 23);
  img.fillRect(left, 28, width, 6, ...stone[1]);
  for (let x = left; x < right; x += 8) {
    img.fillRect(x, 29, 1, 5, ...stone[0]);
    img.fillRect(x + 1, 29, 7, 1, ...stone[2]);
  }
  for (const [show, x, step] of [[piece === 'start' || piece === 'lone', left, left - 3],
    [piece === 'end' || piece === 'lone', right - 10, right - 1]]) {
    if (!show) continue;
    img.fillRect(step, 11, 4, 18, ...ink);
    img.fillRect(step, 12, 4, 15, ...stone[3]);
    img.fillRect(step, 12, 4, 1, ...stone[4]);
    img.fillRect(step, 25, 4, 2, ...stone[1]);
    img.fillRect(x, 1, 10, 35, ...ink);
    img.fillRect(x + 1, 2, 8, 25, ...stone[3]);
    img.fillRect(x + 1, 2, 8, 1, ...stone[4]);
    img.fillRect(x + 1, 26, 8, 8, ...stone[1]);
    img.fillRect(x + 1, 3, 1, 22, ...stone[4]);
    img.fillRect(x + 1, 29, 8, 1, ...stone[2]);
  }
  if (frame < 0) return;
  img.fillRect(9, 27, 14, 9, ...water[1]);
  img.fillRect(9, 27, 14, 1, ...water[2]);
  for (let x = 10; x < 23; x += 3) {
    for (let y = 28; y < 36; y++) {
      if ((y + x - frame * 2) % 6 < 3) img.set(x, y, ...water[2]);
    }
  }
  img.fillRect(7 + frame, 36, 13, 1, ...foam);
  img.fillRect(14 - frame, 38, 5, 1, ...water[2]);
}

function column(img, { ink, stone, water, foam }, piece, frame) {
  const top = piece === 'start' ? 4 : piece === 'lone' ? 3 : 0;
  const bottom = piece === 'end' ? 28 : piece === 'lone' ? 29 : 32;
  const length = bottom - top;
  img.fillRect(2, top, 28, length, ...ink);
  paving(img, stone, 3, top, 21, length);
  img.fillRect(24, top, 1, length, ...stone[0]);
  img.fillRect(25, top, 4, length, ...stone[1]);
  for (let y = top; y < bottom; y += 8) img.fillRect(25, y, 4, 1, ...stone[2]);
  for (const [show, y, step] of [[piece === 'start' || piece === 'lone', top, top - 3],
    [piece === 'end' || piece === 'lone', bottom - 9, bottom - 1]]) {
    if (!show) continue;
    img.fillRect(5, step, 20, 4, ...ink);
    img.fillRect(6, step, 18, 3, ...stone[2]);
    img.fillRect(0, y, 32, 9, ...ink);
    img.fillRect(1, y + 1, 29, 6, ...stone[3]);
    img.fillRect(1, y + 1, 29, 1, ...stone[4]);
    img.fillRect(24, y + 2, 6, 6, ...stone[1]);
  }
  if (frame < 0) return;
  img.fillRect(24, 9, 8, 14, ...water[1]);
  img.fillRect(24, 9, 1, 14, ...water[2]);
  for (let y = 10; y < 22; y += 3) {
    const x = 25 + (y + frame * 2) % 5;
    img.fillRect(x, y, 2, 1, ...water[2]);
  }
  img.fillRect(31, 10 + frame, 1, 10, ...foam);
}

export function buildDam(outDir, files, palette, features) {
  const colour = (ramp, step) => hexRgb(palette.ramps[ramp].colours[step]);
  const colours = {
    ink: colour('outline', 1), stone: palette.ramps.stone.colours.map(hexRgb),
    water: [colour('water', 2), colour('water', 4), colour('cloth_cool', 2)],
    foam: colour('highlight', 2),
  };
  const pieces = { row: {}, column: {} };
  for (const [axis, draw, height] of [['row', row, 40], ['column', column, 32]]) {
    for (const piece of PIECES) {
      const id = `dam.${axis}.${piece}`;
      const frames = piece === 'spillway' ? 4 : 1;
      const strip = new Img(32 * frames, height);
      for (let frame = 0; frame < frames; frame++) {
        const tile = new Img(32, height);
        draw(tile, colours, piece, frames === 1 ? -1 : frame);
        strip.drawAll(tile, 32 * frame, 0);
      }
      const file = `world/dam/${axis}.${piece}.png`;
      strip.save(path.join(outDir, file));
      files[file] = { kind: 'feature', origin: 'project', credits: [{ ...PROJECT_CREDIT, sources: ['drawn in code: tools/asset-pipeline/lib/build-dam.mjs'] }] };
      features[id] = {
        file, kind: 'dam', size: [strip.w, strip.h], anchor: [16, 32], sortY: 15, footprint: [[0, 0]],
        ...(frames > 1 ? { frames, frameSize: [32, height], frameMs: 160 } : {}),
      };
      pieces[axis][piece] = id;
    }
  }
  return { kind: 'dam', pieces };
}
