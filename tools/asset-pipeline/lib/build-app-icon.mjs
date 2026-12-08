import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';
import { ICO_SIZES, ICNS_SIZES, PNG_SIZES } from './icon-sizes.mjs';
import { ARGB_CHUNK_SIZES, writeIco, writeIcns } from './icon-containers.mjs';
import { encodeArgb } from './icns-argb.mjs';
import { Img } from './img.mjs';
import { appleIconCoverage } from './apple-icon-shape.mjs';

const masterFolder = 'masters/app-icon';
const masterDirectory = fileURLToPath(new URL('../' + masterFolder, import.meta.url));
const masterName = (size, shaped = false) => shaped ? `icon-mac-${size}.png` : `icon-${size}.png`;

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

/** Centres integer-scaled art, extends its edges and applies the Apple coverage mask. */
export function shapeIcon(master, scale, canvas) {
  const margin = (canvas - master.w * scale) / 2;
  assert(Number.isInteger(margin), 'expected a whole-pixel centring offset');
  const coverage = appleIconCoverage(canvas);
  const image = new Img(canvas, canvas);
  const coordinates = Array.from({ length: canvas }, (_, pixel) =>
    Math.max(0, Math.min(master.w - 1, Math.floor((pixel - margin) / scale))));
  for (let y = 0; y < canvas; y++) {
    for (let x = 0; x < canvas; x++) {
      const alpha = Math.round(coverage[y * canvas + x] * 255);
      if (alpha === 0) continue;
      const source = master.idx(coordinates[x], coordinates[y]);
      const target = image.idx(x, y);
      master.data.copy(image.data, target, source, source + 3);
      image.data[target + 3] = alpha;
    }
  }
  return image;
}

function readMaster(directory, size, shaped = false) {
  const filename = path.join(directory, masterName(size, shaped));
  try {
    const png = fs.readFileSync(filename);
    const image = Img.fromPng(png);
    if (image.w !== size || image.h !== size) throw new Error(`expected ${size}×${size}, got ${image.w}×${image.h}`);
    for (let index = 3; index < image.data.length; index += 4) {
      const alpha = image.data[index];
      if (shaped && alpha !== 255) throw new Error('expected a fully opaque master (alpha 255)');
      if (alpha !== 0 && alpha !== 255) throw new Error('partly transparent pixel (expected alpha 0 or 255)');
    }
    return { png, image };
  } catch (error) {
    throw new Error(`${filename}: ${error.message}`, { cause: error });
  }
}

/** Builds the four app icon files and records their project credits in the manifest. */
export function buildAppIcon(outDir, files, directory = masterDirectory) {
  const masters = new Map();
  for (const [, size, , , shaped] of ICNS_SIZES) {
    const name = masterName(size, shaped);
    if (!masters.has(name)) masters.set(name, readMaster(directory, size, shaped));
  }
  for (const [, size] of ICO_SIZES) {
    const name = masterName(size);
    if (!masters.has(name)) masters.set(name, readMaster(directory, size));
  }
  const rendered = new Map();
  const render = (canvas, size, scale, shaped = false) => {
    const master = masters.get(masterName(size, shaped));
    if (!shaped && canvas === size && scale === 1) return master.png;
    const key = `${canvas}/${size}/${scale}/${shaped}`;
    if (!rendered.has(key)) {
      const draw = shaped ? shapeIcon : centreIcon;
      rendered.set(key, draw(master.image, scale, canvas).toPng());
    }
    return rendered.get(key);
  };
  // The two smallest macOS sizes must be ARGB data: macOS draws a PNG in those chunks as noise.
  const icnsData = (canvas, size, scale, type, shaped) => {
    const png = render(canvas, size, scale, shaped);
    return type in ARGB_CHUNK_SIZES ? encodeArgb(Img.fromPng(png)) : png;
  };
  const save = (name, png, sizes) => {
    const relative = `app-icon/${name}`;
    fs.writeFileSync(path.join(outDir, relative), png);
    const sources = [...new Set(sizes.map(([, size, , , shaped]) => `tools/asset-pipeline/${masterFolder}/${masterName(size, shaped)}`))];
    const credit = { ...PROJECT_CREDIT, sources, notes: 'Drawn pixel by pixel for AgentVerse and dedicated to the public domain (CC0).' };
    files[relative] = { kind: 'app-icon', origin: 'project', credits: [credit] };
  };

  fs.mkdirSync(path.join(outDir, 'app-icon'), { recursive: true });
  save('icon.ico', writeIco(ICO_SIZES.map(([canvas, size, scale]) => ({ size: canvas, png: render(canvas, size, scale) }))), ICO_SIZES);
  save('icon.icns', writeIcns(ICNS_SIZES.map(([canvas, size, scale, type, shaped]) => ({ type, data: icnsData(canvas, size, scale, type, shaped) }))), ICNS_SIZES);
  for (const [canvas, size, scale, name] of PNG_SIZES) save(name, render(canvas, size, scale), [[canvas, size, scale]]);
}
