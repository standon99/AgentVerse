import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img } from './lib/img.mjs';
import { drawText } from './lib/font.mjs';
import { hexRgb } from './lib/pixel.mjs';
import { composeFrame } from './runtime/compose.mjs';
import { damPiece } from './runtime/dam.mjs';
import { terrainOps } from './runtime/terrain.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const assets = path.join(root, 'assets');
const manifest = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'), 'utf8'));
const cached = new Map();
function asset(file) {
  if (!cached.has(file)) cached.set(file, Img.load(path.join(assets, file)));
  return cached.get(file);
}
const palette = manifest.customArt.palette.ramps;
const paper = hexRgb(palette.highlight.colours[1]);
const ink = [...hexRgb(palette.outline.colours[1]), 255];
const grass = hexRgb(palette.grass.colours[2]);
const water = hexRgb(palette.water.colours[2]);
const old = Img.load(new URL('./review-fixtures/dam-quarry-old.png', import.meta.url));
const size = manifest.tileSize;
const review = new Img(404, 423).fill(...paper);
const names = ['start', 'middle', 'spillway', 'end', 'lone'];
const farmer = composeFrame(manifest, manifest.presets.farmer.look, 'idle', 's', 0, (file) => {
  const img = asset(file);
  return { width: img.w, height: img.h, data: img.data };
});
const villager = new Img(farmer.width, farmer.height, Buffer.from(farmer.data));

function drawPiece(field, definition, x, y, frame = 0) {
  const [width, height] = definition.frameSize ?? definition.size;
  field.draw(asset(definition.file), (frame % (definition.frames ?? 1)) * width, 0, width, height,
    x - definition.anchor[0], y - definition.anchor[1]);
}

function crossing(axis, span) {
  const row = axis === 'row';
  const width = row ? 6 : 3;
  const height = row ? 3 : 6;
  const field = new Img(width * size, height * size);
  const grid = {
    width, height, ground: () => 'grass',
    depth(x, y) {
      const across = row ? x : y;
      const along = row ? y : x;
      return across >= 2 && across < span + 2 ? (along === 0 ? 3 : 1) : 0;
    },
  };
  for (const op of terrainOps(manifest, grid)) {
    const image = asset(op.file);
    if (op.decal) field.drawAll(image, op.x, op.y);
    else field.draw(image, op.sx, op.sy, op.w, op.h, op.x, op.y);
  }
  for (let index = 0; index < span + 2; index++) {
    const { piece } = damPiece({ axis, spillway: index === 2, hasBefore: index > 0, hasAfter: index <= span });
    const definition = manifest.features[manifest.connectors.dam.pieces[axis][piece]];
    drawPiece(field, definition, (row ? index + 1 : 1) * size + size / 2,
      (row ? 2 : index + 2) * size, span - 2);
  }
  if (span === 3) field.drawAll(villager, row ? 80 : 16, row ? -5 : 20);
  return field;
}

for (const [span, x] of [[2, 4], [3, 204]]) {
  drawText(review, `E-W / ${span} WATER TILES`, x, 5, ink);
  review.drawAll(crossing('row', span), x, 16);
  drawText(review, `N-S / ${span} WATER TILES`, x, 117, ink);
  review.drawAll(crossing('column', span), x, 128);
}

for (const [index, axis] of ['row', 'column'].entries()) {
  const x = 4 + index * 200;
  drawText(review, `${axis.toUpperCase()} OLD / NEW`, x, 325, ink);
  review.fillRect(x, 336, 160, 42, ...water);
  review.fillRect(x, 384, 160, 38, ...water);
  review.draw(old, 0, index * 48, 160, index === 0 ? 48 : 32, x, 336);
  for (const [i, name] of names.entries()) {
    const definition = manifest.features[`dam.${axis}.${name}`];
    drawPiece(review, definition, x + 16 + i * size, 414);
  }
}

const buildings = new Img(234, 122).fill(...grass);
for (const [index, name] of ['quarry', 'mine', 'old quarry'].entries()) {
  const x = 5 + index * 78;
  if (name === 'old quarry') buildings.draw(old, 0, 80, 64, 104, x, 3);
  else drawPiece(buildings, manifest.buildings[name], x + 16, 107);
  drawText(buildings, name.toUpperCase(), x, 112, ink);
}
const sheet = new Img(review.w * 6, (review.h + buildings.h) * 4).fill(...paper);
for (const [scale, x] of [[2, 0], [4, review.w * 2]]) {
  sheet.drawAll(review.scale(scale), x, 0);
  sheet.drawAll(buildings.scale(scale), x, 423 * scale);
}
sheet.save(path.join(root, 'art-renders', 'dam.png'));
