import path from 'node:path';
import { Img } from './img.mjs';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';
import { SHIMMER_STRIPS } from '../runtime/water-shimmer.mjs';

// Each stroke is [x, y, length, number of bright pixels at the left].
const STROKES = {
  glint: [
    [[3, 2, 1, 1]],
    [[3, 2, 4, 1]],
    [[3, 2, 4, 1], [5, 3, 2, 0]],
    [[4, 2, 3, 1], [6, 3, 3, 0]],
    [[5, 2, 1, 0], [8, 3, 1, 0]],
    [[8, 3, 1, 0]],
  ],
  wave: [
    [[4, 3, 2, 0], [6, 2, 5, 1], [11, 3, 2, 0]],
    [[4, 3, 2, 0], [6, 2, 7, 2], [13, 3, 2, 0]],
    [[5, 3, 2, 0], [7, 2, 7, 2], [14, 3, 2, 0]],
    [[6, 3, 1, 0], [8, 2, 7, 1], [15, 3, 2, 0]],
    [[9, 2, 1, 0], [11, 2, 4, 0], [15, 3, 2, 0]],
    [[13, 2, 1, 0], [15, 3, 2, 0]],
  ],
};

export function buildWaterShimmer(outDir, files, palette) {
  // The water ramp's lightest colour is the shallow water itself, so a glint in it would not show. The foam
  // colours are the two lightest of the cool cloth ramp: the lightest is the pale edge the banks are drawn with.
  const [light, brightest] = palette.ramps.cloth_cool.colours.slice(-2)
    .map((hex) => hex.slice(1).match(/../g).map((pair) => Number.parseInt(pair, 16)));
  const effects = {};
  for (const [kind, { width, height, frames, frameMs }] of Object.entries(SHIMMER_STRIPS)) {
    const strip = new Img(width * frames, height);
    STROKES[kind].forEach((strokes, index) => {
      for (const [x, y, length, brightPixels] of strokes) {
        for (let pixel = 0; pixel < length; pixel++) {
          strip.set(index * width + x + pixel, y, ...(pixel < brightPixels ? brightest : light));
        }
      }
    });
    const id = `water_${kind}`;
    const file = `world/effects/${id}.png`;
    strip.save(path.join(outDir, file));
    files[file] = {
      kind: 'effect', origin: 'project',
      credits: [{ ...PROJECT_CREDIT, sources: [`drawn in code: tools/asset-pipeline/lib/water-shimmer.mjs (${id})`] }],
    };
    effects[id] = { file, frameSize: [width, height], frames, frameMs };
  }
  return effects;
}
