// Render the props at game zoom, enlarged, and beside village buildings.
// usage: node review-props.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img } from './lib/img.mjs';
import { drawText } from './lib/font.mjs';
import { terrainOps } from './runtime/terrain.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const assets = path.join(root, 'assets');
const manifest = JSON.parse(fs.readFileSync(path.join(assets, 'manifest.json'), 'utf8'));
const images = new Map();
const image = (file) => {
  if (!images.has(file)) images.set(file, Img.load(path.join(assets, file)));
  return images.get(file);
};
const tile = manifest.tileSize;
const grass = image(manifest.terrain.sheet).crop(tile, tile, tile, tile);
const props = ['bench', 'barrel', 'crate', 'sacks', 'hay_bale', 'woodpile', 'flower_planter', 'scarecrow', 'cart'];

function drawSprites(target, placements) {
  const items = placements.map(([id, x, y]) => {
    const sprite = manifest.props[id] ?? manifest.buildings[id] ?? manifest.features[id];
    const top = y - sprite.anchor[1];
    return { sprite, left: x - sprite.anchor[0], top, sort: top + sprite.sortY };
  });
  items.sort((a, b) => a.sort - b.sort);
  for (const { sprite, left, top } of items) target.drawAll(image(sprite.file), left, top);
}

function lineup(columns, cellWidth) {
  const rowHeight = 54;
  const cart = manifest.props.cart;
  const cartOverhang = Math.max(0, (cart.size[0] - cellWidth) / 2);
  const target = new Img(columns * cellWidth + cartOverhang + 6, Math.ceil(props.length / columns) * rowHeight);
  for (let y = 0; y < target.h; y += tile) for (let x = 0; x < target.w; x += tile) target.drawAll(grass, x, y);
  drawSprites(target, props.map((id, i) => [
    id,
    (i % columns) * cellWidth + Math.floor(cellWidth / 2) - (id === 'cart' ? cart.size[0] / 2 - cart.anchor[0] : 0),
    Math.floor(i / columns) * rowHeight + 48,
  ]));
  return target;
}

function scene() {
  const width = 11, height = 6;
  const grid = {
    width, height,
    ground: (x, y) => (y >= 4 && x >= 8 ? 'tilled_soil' : y === 4 && x < 8 ? 'road' : 'grass'),
    depth: () => 0,
  };
  const target = new Img(width * tile, height * tile);
  for (const op of terrainOps(manifest, grid)) {
    if (op.decal) target.drawAll(image(op.file), op.x, op.y);
    else target.draw(image(op.file), op.sx, op.sy, op.w, op.h, op.x, op.y);
  }
  const placements = [
    ['shop', 2, 3], ['barrel', 0, 3], ['barrel', 1, 3], ['crate', 1, 4], ['sacks', 0, 4],
    ['hut', 6, 3], ['woodpile', 5, 3], ['flower_planter', 8, 3],
    ['scarecrow', 9, 4], ['crop.growing', 8, 5], ['crop.seedling', 9, 5], ['crop.growing', 10, 5],
  ];
  drawSprites(target, placements.map(([id, x, y]) => [id, x * tile + tile / 2, (y + 1) * tile]));
  return target;
}

const panels = [
  ['2x - GAME ZOOM', lineup(9, 52).scale(2)],
  ['6x - PIXEL DETAIL', lineup(3, 66).scale(6)],
  ['3x - VILLAGE SCENE', scene().scale(3)],
];
const sheet = new Img(Math.max(...panels.map(([, panel]) => panel.w)), panels.reduce((sum, [, panel]) => sum + panel.h + 24, 0)).fill(226, 218, 200);
let top = 0;
for (const [label, panel] of panels) {
  const left = Math.floor((sheet.w - panel.w) / 2);
  drawText(sheet, label, left + 8, top + 8, [40, 32, 38, 255]);
  sheet.drawAll(panel, left, top + 24);
  top += panel.h + 24;
}
sheet.save(path.join(root, 'art-renders', 'props.png'));
