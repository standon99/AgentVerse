import path from 'node:path';
import { Img } from './lib/img.mjs';
import { ANIMALS } from './lib/animal-models.mjs';
import { animalColumns, renderAnimalSheet } from './lib/build-animals.mjs';
import { BUTTERFLY_COLOURS, CRITTERS, butterflyStrip } from './lib/build-critters.mjs';

const grass = Img.load('assets/world/terrain/terrain_summer.png').crop(32, 32, 32, 32);
const tiles = new Img(8 * 32, 12 * 32);
for (let y = 0; y < tiles.h; y += 32) {
  for (let x = 0; x < tiles.w; x += 32) tiles.draw(grass, 0, 0, 32, 32, x, y);
}

let row = 0;
const sheets = new Map();
function draw(definition, column, facing, x, y) {
  const { w, h, ax, ay } = definition.frame;
  if (!sheets.has(definition)) sheets.set(definition, renderAnimalSheet(definition, Object.values(definition.variants)[0]));
  const sheet = sheets.get(definition);
  tiles.draw(sheet, column * w, facing * h, w, h, x - ax, y - ay);
}
for (const definition of Object.values(CRITTERS)) {
  for (let facing = 0; facing < 4; facing++, row++) {
    for (let column = 0; column < animalColumns(definition).count; column++) {
      draw(definition, column, facing, column * 32 + 16, row * 32 + 22);
    }
  }
}
BUTTERFLY_COLOURS.forEach((_, index) => {
  const strip = butterflyStrip(index);
  for (let frame = 0; frame < 2; frame++) tiles.draw(strip, frame * 7, 0, 7, 5, (index * 2 + frame) * 32 + 13, row * 32 + 14);
});
for (const facing of [3, 2]) {
  row++;
  [CRITTERS.rabbit, ANIMALS.chicken, CRITTERS.fox, ANIMALS.cat, ANIMALS.dog].forEach((definition, index) =>
    draw(definition, animalColumns(definition).cols.idle[0], facing, index * 40 + 28, row * 32 + 24));
}
const sheet = new Img(tiles.w * 12, tiles.h * 8 + 2 * 32 * 2).fill(45, 56, 40);
sheet.drawAll(tiles.scale(8), 0, 0);
sheet.drawAll(tiles.scale(4), tiles.w * 8, 0);
sheet.drawAll(tiles.crop(0, 9 * 32, tiles.w, 2 * 32).scale(2), 0, tiles.h * 8);
sheet.save(path.join('art-renders', 'critters.png'));

