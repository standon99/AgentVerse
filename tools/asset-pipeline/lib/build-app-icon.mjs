import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';
import { ICO_SIZES, ICNS_SIZES, PNG_SIZES } from './icon-sizes.mjs';
import { writeIco, writeIcns } from './icon-containers.mjs';
import { Img } from './img.mjs';

const masterFolder = 'masters/app-icon';
const masterDirectory = fileURLToPath(new URL('../' + masterFolder, import.meta.url));
const masterName = (size) => `icon-${size}.png`;

/** Copies integer-scaled pixels to the centre of a square transparent canvas. */
export function centreIcon(master, scale, canvas) {
  const scaled = master.scale(scale);
  const margin = (canvas - scaled.w) / 2;
  const image = new Img(canvas, canvas);
  for (let row = 0; row < scaled.h; row++) {
    scaled.data.copy(image.data, image.idx(margin, margin + row), scaled.idx(0, row), scaled.idx(0, row + 1));
  }
  return image;
}

function readMaster(directory, size) {
  const filename = path.join(directory, masterName(size));
  try {
    const png = fs.readFileSync(filename);
    const image = Img.fromPng(png);
    if (image.w !== size || image.h !== size) throw new Error(`expected ${size}×${size}, got ${image.w}×${image.h}`);
    for (let index = 3; index < image.data.length; index += 4) {
      const alpha = image.data[index];
      if (alpha !== 0 && alpha !== 255) throw new Error('partly transparent pixel (expected alpha 0 or 255)');
    }
    return { png, image };
  } catch (error) {
    throw new Error(`${filename}: ${error.message}`, { cause: error });
  }
}

/** Builds the four app icon files and records their project credits in the manifest. */
export function buildAppIcon(outDir, files, directory = masterDirectory) {
  const masters = new Map([16, 24, 32].map((size) => [size, readMaster(directory, size)]));
  const rendered = new Map();
  const render = (canvas, size, scale) => {
    const master = masters.get(size);
    if (canvas === size && scale === 1) return master.png;
    const key = `${canvas}/${size}/${scale}`;
    if (!rendered.has(key)) rendered.set(key, centreIcon(master.image, scale, canvas).toPng());
    return rendered.get(key);
  };
  const save = (name, png, sizes) => {
    const relative = `app-icon/${name}`;
    fs.writeFileSync(path.join(outDir, relative), png);
    const sources = [...new Set(sizes.map(([, size]) => `tools/asset-pipeline/${masterFolder}/${masterName(size)}`))];
    const credit = { ...PROJECT_CREDIT, sources, notes: 'Drawn pixel by pixel for AgentVerse and dedicated to the public domain (CC0).' };
    files[relative] = { kind: 'app-icon', origin: 'project', credits: [credit] };
  };

  fs.mkdirSync(path.join(outDir, 'app-icon'), { recursive: true });
  save('icon.ico', writeIco(ICO_SIZES.map(([canvas, size, scale]) => ({ size: canvas, png: render(canvas, size, scale) }))), ICO_SIZES);
  save('icon.icns', writeIcns(ICNS_SIZES.map(([canvas, size, scale, type]) => ({ type, png: render(canvas, size, scale) }))), ICNS_SIZES);
  for (const [canvas, size, scale, name] of PNG_SIZES) save(name, render(canvas, size, scale), [[canvas, size, scale]]);
}
