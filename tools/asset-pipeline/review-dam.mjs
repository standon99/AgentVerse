import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img, load } from './lib/img.mjs';
import { drawText } from './lib/font.mjs';
import { hexRgb } from './lib/pixel.mjs';
import { composeFrame } from './runtime/compose.mjs';
import { damPiece } from './runtime/dam.mjs';
import { terrainOps } from './runtime/terrain.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const assets = path.join(root, 'assets');
const manifest = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'), 'utf8'));
const loadAsset = (file) => load(path.join(assets, file));
const palette = manifest.customArt.palette.ramps;
const paper = hexRgb(palette.highlight.colours[1]);
const ink = [...hexRgb(palette.outline.colours[1]), 255];
const review = new Img(464, 326).fill(...paper);
const tileSize = manifest.tileSize;

function piece(axis, index) {
  const chosen = damPiece({ axis, spillway: index === 2, hasBefore: index > 0, hasAfter: index < 4 });
  return manifest.features[manifest.connectors.dam.pieces[axis][chosen.piece]];
}

function drawPiece(field, definition, x, y, frame = 0) {
  const [width, height] = definition.frameSize ?? definition.size;
  field.draw(loadAsset(definition.file), frame * width, 0, width, height, x, y);
}

for (const [axis, left] of [['row', 4], ['column', 236]]) {
  const row = axis === 'row';
  const field = new Img(224, 224);
  const grid = {
    width: 7, height: 7, ground: () => 'grass',
    depth: (x, y) => {
      const across = row ? x : y;
      const downstream = row ? y : x;
      return downstream < 3 && across >= 2 && across <= 4 ? 3
        : downstream <= 3 && across >= 2 && across <= 4 ? 1
        : downstream === 4 && across >= 2 && across <= 4 ? 1
        : downstream > 4 && across === 3 ? 1 : 0;
    },
  };
  for (const op of terrainOps(manifest, grid)) {
    const image = loadAsset(op.file);
    if (op.decal) field.drawAll(image, op.x, op.y);
    else field.draw(image, op.sx, op.sy, op.w, op.h, op.x, op.y);
  }
  for (let index = 0; index < 5; index++) {
    const x = row ? index + 1 : 3;
    const y = row ? 3 : index + 1;
    drawPiece(field, piece(axis, index), x * tileSize, y * tileSize);
  }
  const look = manifest.presets.farmer.look;
  const frame = composeFrame(manifest, look, 'idle', 's', 0, (file) => {
    const image = loadAsset(file);
    return { width: image.w, height: image.h, data: image.data };
  });
  field.drawAll(new Img(frame.width, frame.height, Buffer.from(frame.data)), (row ? 2 : 3) * tileSize - 16, (row ? 3 : 2) * tileSize + 16 - 61);
  drawText(review, axis.toUpperCase() + ' DAM', left, 6, ink);
  review.drawAll(field, left, 18);
  drawText(review, 'SPILLWAY FRAMES', left, 254, ink);
  for (let frame = 0; frame < 4; frame++) {
    const x = left + 48 * frame;
    review.fillRect(x, 268, 32, 48, ...hexRgb(palette.water.colours[1]));
    drawPiece(review, piece(axis, 2), x, 268, frame);
  }
}

review.scale(4).save(path.join(root, 'art-renders', 'dam.png'));
