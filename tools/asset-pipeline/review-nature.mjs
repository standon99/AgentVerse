// Draw the nature set over a field using the reference terrain painter.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { load, Img } from './lib/img.mjs';
import { terrainOps } from './runtime/terrain.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const assets = path.join(root, 'assets');
const manifest = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'), 'utf8'));
const image = (file) => load(path.join(assets, file));
const tile = manifest.tileSize;
const grid = { width: 24, height: 14, ground: () => 'grass', depth: () => 0 };
const field = new Img(grid.width * tile, grid.height * tile);

// The reference painter hashes the fixed cell coordinates for a repeatable field.
for (const op of terrainOps(manifest, grid)) {
  const source = image(op.file);
  if (op.decal) field.drawAll(source, op.x, op.y);
  else field.draw(source, op.sx, op.sy, op.w, op.h, op.x, op.y);
}

const nature = Object.values(manifest.features).filter(({ file }) => file?.startsWith('world/nature/'));
const places = nature.map((feature, index) => ({
  feature,
  x: [2, 7, 12, 17, 21][index % 5],
  y: index < 5 ? 4 : index < 10 ? 9 : 12,
}));
function place(feature, x, y) {
  field.drawAll(image(feature.file), x * tile + tile / 2 - feature.anchor[0], (y + 1) * tile - feature.anchor[1]);
}
for (const { feature, x, y } of places) {
  if (feature.shadow) place(manifest.features[feature.shadow], x, y);
}
for (const { feature, x, y } of places) place(feature, x, y);

field.scale(3).save(path.join(root, 'art-renders', 'nature-review.png'));
