import { Img } from './img.mjs';
import { hexRgb, outlineOutside } from './pixel.mjs';

const colours = (values) => values.split(' ').map(hexRgb);

export function swagStrip() {
  const sheet = new Img(36, 48);
  const [edge, shade, cloth, light, tie, stick] = colours('#443334 #917352 #ceb185 #eed4a1 #563e37 #a06d46');
  for (let facing = 0; facing < 4; facing++) for (let level = 1; level <= 3; level++) {
    const frame = new Img(12, 12);
    const centre = facing === 3 ? 4 : 7;
    const side = facing === 3 ? 1 : -1;
    for (let step = 0; step < 6; step++) {
      const x = centre + step * side;
      const y = 2 + Math.floor(step * 0.75);
      frame.set(x, y, ...edge, 255);
      frame.set(x, y - 1, ...stick, 255);
    }
    for (let y = 3; y <= 8 + level; y++) for (let x = 0; x < 12; x++) {
      const width = Math.min(level + 1, y - 2, 9 + level - y);
      if (Math.abs(x - centre) > width) continue;
      const atEdge = Math.abs(x - centre) === width || y === 8 + level;
      frame.set(x, y, ...(atEdge ? edge : x < centre ? light : x > centre + 1 ? shade : cloth), 255);
    }
    frame.fillRect(centre - 1, 3, 3, 1, ...tie, 255);
    frame.set(centre, 2, ...light, 255);
    sheet.drawAll(frame, (level - 1) * 12, facing * 12);
  }
  return sheet;
}

export function cartStrip(empty) {
  const sheet = new Img(empty.w * 5, empty.h);
  const [bark, wood, cut, ring, edge, dark, stone, top] = colours('#513735 #916447 #e1bf83 #b18a57 #393441 #62606a #9999a0 #c4bec0');
  for (let frame = 0; frame < 5; frame++) {
    const cart = empty.clone();
    if (frame === 1 || frame === 2) {
      const logs = frame === 1 ? [[10, 12, 23], [15, 15, 23]] : [[8, 11, 24], [13, 14, 24], [12, 6, 25], [17, 10, 24]];
      for (const [x, y, length] of logs) {
        cart.fillRect(x + 1, y, length - 2, 6, ...bark, 255);
        cart.fillRect(x + 1, y + 1, length - 3, 3, ...wood, 255);
        cart.fillRect(x + length - 5, y + 1, 4, 4, ...cut, 255);
        cart.fillRect(x + length - 4, y, 2, 6, ...cut, 255);
        cart.set(x + length - 3, y + 3, ...ring, 255);
      }
    }
    if (frame >= 3) {
      const blocks = frame === 3 ? [[10, 10, 13], [23, 12, 14]] : [[7, 11, 12], [27, 10, 14], [12, 5, 15], [25, 3, 12], [18, 10, 14]];
      for (const [x, y, width] of blocks) {
        cart.fillRect(x, y + 1, width, 8, ...edge, 255);
        cart.fillRect(x + 1, y, width - 3, 4, ...top, 255);
        cart.fillRect(x + 1, y + 4, width - 5, 4, ...stone, 255);
        cart.fillRect(x + width - 4, y + 3, 3, 5, ...dark, 255);
      }
    }
    if (frame > 0) cart.draw(empty, 4, 18, 41, empty.h - 18, 4, 18);
    sheet.drawAll(cart, frame * empty.w, 0);
  }
  return sheet;
}

export function libraryImage(roof, gable, wall, door) {
  const image = new Img(104, 108);
  const [edge, mortar, light, dark, glass, sill, page, gold, red, green, blue] = colours(
    '#413a45 #a89683 #d7c8ab #725e56 #262d3e #b09577 #f5dfac #c59258 #a6544d #65927e #718eb1',
  );
  const rect = (x, y, width, height, colour) => image.fillRect(x, y, width, height, ...colour, 255);
  image.draw(wall, 0, 0, 96, 68, 4, 34);
  for (let y = 47; y < 101; y += 7) {
    rect(4, y, 96, 1, mortar);
    for (let x = 8 + (y % 2) * 8; x < 98; x += 16) rect(x, y + 1, 1, 6, mortar);
  }
  image.drawAll(roof.img, 0, 1);
  for (const x of [7, 33, 67, 93]) {
    rect(x, 48, 4, 52, mortar);
    rect(x, 48, 2, 52, light);
  }
  for (const cx of [22, 82]) {
    // Dressed arch around a dark interior. The shelves sit behind a central mullion.
    for (let y = 54; y <= 89; y++) {
      const half = y < 64 ? Math.floor(10 * Math.sqrt(1 - ((64 - y) / 11) ** 2)) : 10;
      rect(cx - half, y, half * 2 + 1, 1, light);
      if (y > 57) rect(cx - Math.max(1, half - 3), y, 2 * Math.max(1, half - 3) + 1, 1, glass);
    }
    for (const [row, books] of [[71, [red, gold, green, blue, red]], [83, [blue, red, page, green, gold]]]) {
      books.forEach((colour, index) => {
        const height = 4 + (index * 2 + row) % 5;
        rect(cx - 7 + index * 3, row - height, 2, height, colour);
      });
      rect(cx - 7, row, 15, 2, sill);
    }
    rect(cx, 61, 1, 28, blue);
    rect(cx - 11, 89, 23, 3, sill);
    rect(cx - 11, 89, 23, 1, light);
  }
  rect(38, 56, 28, 47, dark);
  image.drawAll(door, 52 - Math.floor(door.w / 2), 101 - door.h);
  image.drawAll(gable.img, 34, 32);
  rect(43, 56, 18, 13, edge);
  rect(50, 54, 4, 2, sill);
  rect(45, 59, 14, 8, gold);
  rect(45, 59, 6, 6, page);
  rect(53, 59, 6, 6, page);
  rect(51, 61, 2, 6, sill);
  rect(46, 62, 4, 1, sill);
  rect(54, 62, 4, 1, sill);
  for (const [x, y, width] of [[39, 100, 26], [36, 103, 32], [33, 106, 38]]) {
    rect(x, y, width, 2, sill);
    rect(x, y, width, 1, light);
  }
  outlineOutside(image, edge);
  return image;
}
