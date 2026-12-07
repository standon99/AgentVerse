import path from 'node:path';
import { Img } from './img.mjs';
import { hexRgb } from './pixel.mjs';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';

const PIECES = ['middle', 'start', 'end', 'lone', 'spillway'];

function row(img, colours, piece, frame) {
  const { ink, stone, flag, water, foam } = colours;
  const lone = piece === 'lone';
  const left = lone ? 4 : 0;
  const right = lone ? 28 : 32;
  const foot = lone ? 35 : 45;
  // Continuous courses across connected tiles. The upper face projects forward in three pitches.
  for (let y = 17; y < foot; y++) {
    const course = Math.floor((y - 17) / 5);
    for (let x = left; x < right; x++) {
      const joint = (x + (course % 2) * 4) % 8 === 0;
      const seam = (y - 17) % 5 === 4;
      const shade = y < 24 ? 3 : y < 34 ? 2 : 1;
      const chipped = !joint && !seam && (x * 7 + course * 11) % 19 < 2;
      img.set(x, y, ...(y === foot - 1 ? ink : stone[Math.max(0, shade - Number(joint || seam) * 2 - Number(chipped))]));
      if (y === 25 || y === 35) img.set(x, y, ...stone[shade + 1]);
    }
  }
  img.fillRect(left, 7, right - left, 10, ...flag);
  img.fillRect(left, 6, right - left, 1, ...ink);
  img.fillRect(left, 7, right - left, 1, ...stone[4]);
  img.fillRect(left, 11, right - left, 1, ...stone[2]);
  img.fillRect(left, 17, right - left, 1, ...stone[0]);
  for (let x = 4; x < right; x += 8) {
    img.fillRect(x, 8, 1, 3, ...stone[2]);
    img.fillRect(x + 3, 12, 1, 5, ...stone[2]);
  }
  function buttress(atLeft) {
    for (let y = 4; y < foot; y++) {
      const width = y < 16 ? 6 : y < 29 ? 7 : 9;
      const inset = y < 16 ? 2 : y < 29 ? 1 : 0;
      const x = atLeft ? left + inset : right - width - inset;
      img.fillRect(x, y, width, 1, ...ink);
      if (y === 4 || y === foot - 1) continue;
      const face = y < 11 ? flag : stone[y % 5 === 4 ? 0 : y < 29 ? 3 : 2];
      img.fillRect(x + 1, y, width - 2, 1, ...face);
      if (y >= 11 && y % 5 !== 4) img.set(x + 1, y, ...stone[4]);
    }
  }
  if (piece === 'start' || lone) buttress(true);
  if (piece === 'end' || lone) buttress(false);
  if (frame < 0) return;
  const lip = lone ? 12 : 13;
  img.fillRect(10, 6, 12, lip - 6, ...water[0]);
  img.fillRect(10, lip, 12, foot - lip, ...water[1]);
  img.fillRect(10, lip, 12, 2, ...foam);
  for (let x = 11; x < 22; x += 3) {
    for (let y = lip + 2; y < foot; y++) {
      if ((y - frame * 2 + x * 2) % 8 < 4) img.set(x, y, ...water[2]);
    }
  }
  img.fillRect(6, foot - 2, 20, 2, ...water[2]);
  img.fillRect(11 - frame % 2, foot - 1, 10 + frame % 2, 1, ...foam);
  img.fillRect(7 + frame, foot + 1, 4, 1, ...water[2]);
  img.fillRect(19 - frame, foot + 2, 5, 1, ...water[2]);
}

function column(img, colours, piece, frame) {
  const { ink, stone, flag, water, foam } = colours;
  const lone = piece === 'lone';
  const top = lone ? 4 : 0;
  const bottom = lone ? 28 : 32;
  img.fillRect(1, top, 30, bottom - top, ...ink);
  img.fillRect(2, top, 7, bottom - top, ...stone[3]);
  img.fillRect(23, top, 7, bottom - top, ...stone[1]);
  img.fillRect(3, top, 2, bottom - top, ...stone[2]);
  img.fillRect(28, top, 2, bottom - top, ...stone[0]);
  img.fillRect(10, top, 12, bottom - top, ...flag);
  img.fillRect(10, top, 1, bottom - top, ...stone[4]);
  img.fillRect(21, top, 1, bottom - top, ...stone[2]);
  for (let y = top; y < bottom; y++) {
    if (y % 5 === 4) {
      img.fillRect(2, y, 7, 1, ...stone[1]);
      img.fillRect(23, y, 7, 1, ...stone[0]);
    }
    if (y % 8 === 7) img.fillRect(11, y, 10, 1, ...stone[2]);
    if (y % 8 === 3) img.set(16, y, ...stone[2]);
  }
  for (const y of [piece === 'start' || lone ? top : -10, piece === 'end' || lone ? bottom - 4 : -10]) {
    img.fillRect(0, y, 32, 4, ...ink);
    img.fillRect(1, y + 1, 30, 2, ...stone[2]);
    img.fillRect(5, y + 1, 22, 1, ...flag);
    img.fillRect(5, y + 2, 22, 1, ...stone[4]);
  }
  if (frame < 0) return;
  img.fillRect(1, 11, 29, 10, ...water[1]);
  img.fillRect(2, 12, 27, 8, ...water[0]);
  for (let y = 13; y < 20; y += 2) {
    for (let x = 3; x < 29; x++) {
      if ((x + y * 2 - frame * 2) % 8 < 4) img.set(x, y, ...water[2]);
    }
  }
  img.fillRect(22, 12, 1, 8, ...foam);
  img.fillRect(29, 13 + frame % 2, 2, 5, ...foam);
}

export function buildDam(outDir, files, palette, features) {
  const colour = (ramp, step) => hexRgb(palette.ramps[ramp].colours[step]);
  const colours = {
    ink: colour('outline', 1), stone: palette.ramps.stone.colours.map(hexRgb),
    flag: colour('highlight', 0), water: [colour('water', 2), colour('water', 4), colour('cloth_cool', 2)],
    foam: colour('highlight', 2),
  };
  const pieces = { row: {}, column: {} };
  for (const [axis, draw, height] of [['row', row, 48], ['column', column, 32]]) {
    for (const piece of PIECES) {
      const id = `dam.${axis}.${piece}`;
      const frames = piece === 'spillway' || piece === 'lone' ? 4 : 1;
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
