import { Img } from './img.mjs';

const heat = [[180, 43, 29], [238, 75, 24], [255, 135, 29], [255, 193, 54], [255, 239, 145]];

/** Tapered tongues share a fixed bed and bend more as they rise. */
export function paintFlames(image, center, base, index, tongues) {
  const colours = new Uint8Array(image.w * image.h);
  const wave = index * Math.PI / 4;
  for (const { x, width, height, phase } of tongues) {
    const length = Math.round(height + height * 0.17 * Math.sin(wave + phase));
    for (let rise = 0; rise < length; rise++) {
      const progress = rise / length;
      const bend = Math.round(progress * (4 * Math.sin(wave + phase - 3 * progress) + 2 * Math.cos(wave * 2 + phase)));
      const half = Math.floor(width * (1 - progress) ** 0.85);
      for (let across = -half; across <= half; across++) {
        const px = center + x + across + bend;
        const py = base - rise;
        if (px < 0 || px >= image.w || py < 0 || py >= image.h) continue;
        const core = Math.round(Math.sin(wave + phase) * (1 - progress));
        const depth = half - Math.abs(across - core);
        const colour = 1 + Number(depth > 0) + Number(depth > 1 || progress < 0.35) +
          Number(depth > 1 && progress < 0.68) + Number(depth > 2 && progress < 0.38);
        const pixel = py * image.w + px;
        colours[pixel] = Math.max(colours[pixel], colour);
      }
    }
  }
  colours.forEach((colour, pixel) => {
    if (colour) image.set(pixel % image.w, Math.floor(pixel / image.w), ...heat[colour - 1]);
  });
}

export function paintSparks(image, center, base, index, forge = false) {
  for (const [x, offset, direction] of [[-9, 0, -1], [7, 3, 1], [1, 6, -1]]) {
    const age = (index + offset) % 8;
    if (age > 5) continue;
    const rise = (forge ? 5 : 10) + age * (forge ? 1.5 : 2.5);
    image.set(center + x + direction * Math.floor(age / 2), base - Math.floor(rise), ...heat[age < 2 ? 4 : age < 4 ? 2 : 0]);
  }
}

export function campfireArt() {
  const cold = new Img(32, 18);
  const stone = [[54, 49, 52], [92, 88, 86], [127, 126, 119], [156, 157, 146]];
  const rocks = [[8, 6], [13, 4], [19, 4], [24, 6], [26, 10], [22, 14], [16, 15], [10, 14], [5, 10]];
  cold.fillRect(7, 7, 18, 7, 55, 38, 32);
  function rock(index) {
    const [x, y] = rocks[index];
    const width = index % 3 === 0 ? 6 : 5;
    cold.fillRect(x - 2, y, width, 2, ...stone[0]);
    cold.fillRect(x - 1, y - 1, width - 2, 4, ...stone[0]);
    cold.fillRect(x - 1, y - 2, width - 2, 3, ...stone[1]);
    cold.fillRect(x - 1, y - 2, width - 3, 1, ...stone[2]);
    cold.set(x + index % 2, y - 2, ...stone[3]);
    if (index % 2 === 0) cold.set(x - 1, y, ...stone[2]);
  }
  for (let index = 0; index < 5; index++) rock(index);
  for (let index = 0; index < 12; index++) {
    const shift = Math.floor(index / 3);
    cold.fillRect(9 + index, 8 + shift, 1, 3, 43, 30, 32);
    cold.set(9 + index, 8 + shift, 97, 63, 47);
    cold.fillRect(11 + index, 12 - shift, 1, 3, 53, 36, 32);
    cold.set(11 + index, 12 - shift, 112, 73, 50);
  }
  for (let index = 5; index < rocks.length; index++) rock(index);
  const flames = Array.from({ length: 8 }, (_, index) => {
    const flame = new Img(24, 28);
    paintFlames(flame, 12, 26, index, [
      { x: -5, width: 4, height: 14, phase: 1 },
      { x: 0, width: 5, height: 22, phase: 0 },
      { x: 5, width: 4, height: 17, phase: 4 },
    ]);
    paintSparks(flame, 12, 26, index);
    return flame;
  });
  const smoke = Array.from({ length: 4 }, (_, index) => {
    const wisp = new Img(12, 18);
    for (let y = 2; y < 17; y++) {
      const x = 5 + Math.round(2 * Math.sin(y / 4 - index * Math.PI / 2));
      const opacity = Math.min(y - 1, 17 - y) * 13;
      wisp.fillRect(x, y, y > 7 && y < 13 ? 3 : 2, 1, 142, 132, 129, opacity);
    }
    return wisp;
  });
  return { cold, flames, smoke };
}
