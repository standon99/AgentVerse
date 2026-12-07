import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { Img } from './lib/img.mjs';
import { drawText } from './lib/font.mjs';
import { composeFrame } from './runtime/compose.mjs';

const assets = new URL('../../assets/', import.meta.url);
const out = new URL('../../art-renders/', import.meta.url);
const manifest = JSON.parse(fs.readFileSync(new URL('manifest.json', assets), 'utf8'));
const load = (file) => Img.load(new URL(file, assets));
const grass = load(manifest.terrain.sheet).crop(32, 32, 32, 32);
const ink = [45, 35, 41, 255];

function grassPanel(width, height) {
  const panel = new Img(width, height);
  for (let y = 0; y < height; y += 32) for (let x = 0; x < width; x += 32) panel.drawAll(grass, x, y);
  return panel;
}

const bags = grassPanel(416, 70);
const swag = load(manifest.props.swag.file);
for (const [row, facing] of ['n', 'w', 's', 'e'].entries()) {
  const frame = composeFrame(manifest, manifest.presets.villager.look, 'walk', facing, 1, (file) => {
    const image = load(file);
    return { width: image.w, height: image.h, data: image.data };
  });
  const villager = new Img(frame.width, frame.height, Buffer.from(frame.data));
  for (let size = 0; size < 3; size++) {
    const x = 18 + row * 104 + size * 33;
    bags.draw(swag, size * 12, row * 12, 12, 12, x + (facing === 'e' ? -17 : facing === 'w' ? 5 : 10), 19);
    bags.drawAll(villager, x - 32, 49 - 61);
  }
  drawText(bags, facing.toUpperCase() + '  1 2 3', 8 + row * 104, 56, ink);
}
const carts = grassPanel(344, 57);
const loads = load(manifest.props.cart_loads.file);
for (const [index, label] of ['Empty', 'Wood', 'Full wood', 'Stone', 'Full stone'].entries()) {
  const x = 4 + index * 68;
  carts.draw(loads, index * 64, 0, 64, 40, x, 2);
  drawText(carts, label, x, 45, ink);
}
const buildingIds = ['town_hall', 'library', 'shop'];
const buildingPictures = buildingIds.map((id) => {
  const definition = manifest.buildings[id] ?? manifest.features[id];
  return { image: load(definition.file), anchor: definition.anchor[1] };
});
const baseline = Math.max(...buildingPictures.map(({ anchor }) => anchor)) + 6;
const labelY = baseline + Math.max(...buildingPictures.map(({ image, anchor }) => image.h - anchor)) + 6;
const buildings = grassPanel(688, labelY + 14);
for (const [index, id] of buildingIds.entries()) {
  const { image, anchor } = buildingPictures[index];
  const x = 19 + index * 176;
  buildings.drawAll(image, x, baseline - anchor);
  drawText(buildings, id.replace('_', ' '), x, labelY, ink);
}
const review = new Img(1664, 622 + buildings.h * 2).fill(226, 218, 200);
review.drawAll(bags.scale(4), 0, 0);
review.drawAll(carts.scale(4), 0, 280);
review.drawAll(carts.scale(2), 0, 508);
review.drawAll(buildings.scale(2), 0, 622);
fs.mkdirSync(out, { recursive: true });
review.save(fileURLToPath(new URL('carry.png', out)));
