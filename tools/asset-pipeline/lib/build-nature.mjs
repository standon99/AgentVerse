import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { footColumn, hexToRgb } from './generated.mjs';
import { Img } from './img.mjs';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';

const masters = fileURLToPath(new URL('../masters/nature/', import.meta.url));
export const { pieces: naturePieces } = JSON.parse(fs.readFileSync(path.join(masters, 'pieces.json'), 'utf8'));
const detailDir = 'world/terrain/detail';
const largeShadow = 'shadow.tree_large';

function tuft(index, light, dark) {
  const image = new Img(12, 10);
  const count = 2 + index % 4;
  for (let blade = 0; blade < count; blade++) {
    const x = 1 + blade * 2;
    const foot = 7 + (index + blade) % 3;
    const height = 3 + (index + blade * 2) % 5;
    const lean = (index + blade) % 3 - 1;
    for (let row = 0; row < height; row++) {
      image.set(x + (row >= height / 2 ? lean : 0), foot - row, ...(row === 0 ? dark : light), 170);
    }
  }
  return image;
}

function mottle(index, colour) {
  const image = new Img(20, 12);
  for (let y = 0; y < image.h; y++) for (let x = 0; x < image.w; x++) {
    const radius = ((x - 9.5) / (8 + index % 3)) ** 2 + ((y - 5.5) / (4 + index % 2)) ** 2;
    const edge = 0.75 + ((x * 7 + y * 11 + index * 3) % 13) / 30;
    if ((x + y + index) % 2 === 0 && radius < edge) image.set(x, y, ...colour, 96);
  }
  return image;
}

export function buildNature(outDir, files, palette, world) {
  const clutter = [];
  for (const piece of naturePieces) {
    const { id, file: name, kind, stage } = piece;
    const source = path.join(masters, name);
    const image = Img.load(source);
    const isClutter = kind === 'clutter';
    const file = `${isClutter ? detailDir : 'world/nature'}/${id}.png`;
    const destination = path.join(outDir, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination);
    files[file] = {
      kind: isClutter ? 'decal' : 'feature',
      origin: 'project',
      credits: [{
        ...PROJECT_CREDIT,
        sources: [`tools/asset-pipeline/masters/nature/${name}`],
        notes: "Made for this project with an image model (GPT image), then reduced to the set's pixel grid and palette by tools/asset-pipeline/convert-generated.mjs. CC0.",
      }],
    };
    const size = [image.w, image.h];
    if (isClutter) {
      clutter.push({ file, size });
    } else {
      const sortY = image.h - (kind === 'tree' || kind === 'stump' ? 3 : 2);
      world.features[id] = {
        file, size, anchor: [footColumn(image), sortY], sortY, footprint: [[0, 0]], kind,
        ...(kind === 'tree' ? { stage, shadow: largeShadow } : {}),
      };
    }
  }

  const [, dark, , light] = palette.ramps.grass.colours.map(hexToRgb);
  const drawPieces = (id, count, draw) => Array.from({ length: count }, (_, index) => {
    const image = draw(index);
    const file = `${detailDir}/${id}.${index + 1}.png`;
    image.save(path.join(outDir, file));
    files[file] = {
      kind: 'decal', origin: 'project',
      credits: [{ ...PROJECT_CREDIT, sources: [`drawn in code: tools/asset-pipeline/lib/build-nature.mjs (${id})`] }],
    };
    return { file, size: [image.w, image.h] };
  });
  const detail = [
    { id: 'tufts', perTile: 0.55, pieces: drawPieces('tuft', 12, (index) => tuft(index, light, dark)) },
    { id: 'mottle', perTile: 0.2, pieces: drawPieces('mottle', 6, (index) => mottle(index, dark)) },
    { id: 'clutter', perTile: 0.05, pieces: clutter },
  ];
  world.terrain.grounds.grass.detail = detail;
  world.terrain.grounds.meadow.detail = detail;
  world.terrain.layers.push('8 detail: grass tufts, mottling and clutter in layer order, never on or next to water');

  const original = world.features['shadow.tree'];
  const source = Img.load(path.join(outDir, original.file));
  const shadow = new Img(96, 40);
  for (let y = 0; y < shadow.h; y++) for (let x = 0; x < shadow.w; x++) {
    shadow.set(x, y, ...source.get(Math.floor(x * source.w / shadow.w), Math.floor(y * source.h / shadow.h)));
  }
  const file = `world/features/${largeShadow}.png`;
  shadow.save(path.join(outDir, file));
  files[file] = {
    kind: 'feature', origin: 'derived',
    credits: files[original.file].credits.map((credit) => ({
      ...credit, notes: `${credit.notes} / tree shadow stretched to 96x40 with nearest-neighbour sampling`,
    })),
  };
  world.features[largeShadow] = { file, size: [96, 40], anchor: [48, 20], sortY: 20, footprint: [], kind: 'shadow' };
}
