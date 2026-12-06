import { Img } from './img.mjs';
import { colourCounts, lum, trim } from './pixel.mjs';

const COLOURS = {
  blue_grey: [0, 0], slate: [0, 1], dark_slate: [0, 2],
  brown: [1, 0], dark_brown: [1, 1], red: [1, 2],
};
const PITCHES = {
  steep: [24, 16, 112, 119],
  shallow: [184, 24, 176, 76],
};

// Cut the centre of the chevron and keep its underside for masking the gable wall.
export function gableRoof(sheet, { colour, pitch, width }) {
  const [column, row] = COLOURS[colour];
  const [left, top, maxWidth, height] = PITCHES[pitch];
  if (!Number.isInteger(width) || width < 1 || width > maxWidth) {
    throw new Error(`Gable roof width must be an integer from 1 to ${maxWidth}px for ${pitch} pitch (got ${width})`);
  }
  const start = left + Math.floor((maxWidth - width) / 2);
  const crop = sheet.crop(column * 384 + start, row * 160 + top, width, height);
  const trimmed = trim(crop);
  const img = new Img(width, trimmed.img.h);
  img.drawAll(crop, 0, -trimmed.y);

  const bottom = [];
  for (let x = 0; x < width; x++) {
    let last = -1;
    for (let y = 0; y < img.h; y++) if (img.get(x, y)[3]) last = y;
    bottom.push(last);
  }
  const dark = colourCounts([{ img }]).sort((a, b) => lum(a.rgb) - lum(b.rgb))[0].rgb;
  for (let y = 0; y < img.h; y++) {
    for (const x of [0, width - 1]) if (img.get(x, y)[3]) img.set(x, y, ...dark, 255);
  }
  return { img, bottom };
}
