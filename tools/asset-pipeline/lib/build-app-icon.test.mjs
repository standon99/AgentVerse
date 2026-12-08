import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';
import { buildAppIcon, centreIcon, shapeIcon } from './build-app-icon.mjs';
import { iconErrors } from './check-files.mjs';
import { decodeArgb } from './icns-argb.mjs';
import { readIcns, readIco, writeIco } from './icon-containers.mjs';
import { ICO_SIZES, ICNS_SIZES, PNG_SIZES } from './icon-sizes.mjs';
import { Img } from './img.mjs';
import { appleIconCoverage } from './apple-icon-shape.mjs';

function fixtures(context) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agentverse-app-icon-'));
  context.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const master = (size, shaped = false) => path.join(directory, shaped ? `icon-mac-${size}.png` : `icon-${size}.png`);
  for (const size of [16, 24, 32]) {
    new Img(size, size).fill(size, 100, 200).save(master(size));
  }
  for (const size of [24, 32]) {
    new Img(size, size).fill(200, 100, size).save(master(size, true));
  }
  return { directory, master };
}

test('the output size tables use the specified masters, integer scales and retina types', () => {
  assert.deepEqual(ICO_SIZES, [[16, 16, 1], [24, 24, 1], [32, 32, 1], [48, 24, 2], [64, 32, 2], [128, 32, 4], [256, 32, 8]]);
  assert.deepEqual(ICNS_SIZES, [
    [16, 16, 1, 'ic04', false], [32, 24, 1, 'ic05', true], [128, 32, 3, 'ic07', true],
    [256, 32, 6, 'ic08', true], [512, 32, 13, 'ic09', true], [1024, 32, 26, 'ic10', true],
    [32, 24, 1, 'ic11', true], [64, 24, 2, 'ic12', true], [256, 32, 6, 'ic13', true],
    [512, 32, 13, 'ic14', true],
  ]);
  assert.deepEqual(PNG_SIZES, [[512, 32, 16, 'icon.png'], [32, 32, 1, 'icon-32.png']]);
});

test('scaling copies every RGBA pixel into a block and centring leaves a transparent margin', () => {
  const master = new Img(2, 2, Buffer.from([1, 2, 3, 255, 4, 5, 6, 0, 7, 8, 9, 255, 10, 11, 12, 255]));
  const image = centreIcon(master, 3, 10);
  for (let y = 0; y < 10; y++) {
    for (let x = 0; x < 10; x++) {
      const inside = x >= 2 && y >= 2 && x < 8 && y < 8;
      const expected = inside ? master.get(Math.floor((x - 2) / 3), Math.floor((y - 2) / 3)) : [0, 0, 0, 0];
      assert.deepEqual(image.get(x, y), expected);
    }
  }
});

test('builds four credited icons with unchanged favicon bytes and matching retina PNGs, deterministically', (context) => {
  const { master, directory } = fixtures(context);
  const build = (suffix) => {
    const files = {};
    const output = path.join(directory, suffix);
    buildAppIcon(output, files, directory);
    const bytes = Object.fromEntries(Object.keys(files).map((file) => [file, fs.readFileSync(path.join(output, file))]));
    return { files, bytes };
  };
  const { files, bytes } = build('first');
  assert.deepEqual(Object.keys(files).sort(), ['app-icon/icon-32.png', 'app-icon/icon.icns', 'app-icon/icon.ico', 'app-icon/icon.png']);
  assert.deepEqual(build('second'), { files, bytes });
  assert.deepEqual(bytes['app-icon/icon-32.png'], fs.readFileSync(master(32)));
  assert.equal(Img.fromPng(bytes['app-icon/icon.png']).w, 512);
  assert.deepEqual(readIco(bytes['app-icon/icon.ico']).slice(0, 3).map(({ png }) => png), [16, 24, 32].map((size) => fs.readFileSync(master(size))));
  const chunks = readIcns(bytes['app-icon/icon.icns']);
  const chunk = (type) => chunks.find((candidate) => candidate.type === type);
  for (const [type, equivalent] of [['ic13', 'ic08'], ['ic14', 'ic09']]) {
    assert.deepEqual(chunk(type).data, chunk(equivalent).data);
  }
  // The two smallest sizes are ARGB data holding the same pixels as the tile master and the retina 32.
  assert.deepEqual(decodeArgb(chunk('ic04').data, 16).data, Img.load(master(16)).data);
  assert.deepEqual(decodeArgb(chunk('ic05').data, 32).data, Img.fromPng(chunk('ic11').data).data);
  for (const { type, data } of chunks) {
    assert.equal(data.toString('latin1', 0, 4) === 'ARGB', type === 'ic04' || type === 'ic05', type);
  }
  assert.deepEqual(files['app-icon/icon.icns'].credits[0].sources,
    ['icon-16.png', 'icon-mac-24.png', 'icon-mac-32.png'].map((name) => `tools/asset-pipeline/masters/app-icon/${name}`));
  for (const file of ['app-icon/icon.ico', 'app-icon/icon.icns']) {
    assert.deepEqual(iconErrors(file, files[file], bytes[file]), []);
  }
});

test('checker rejects missing project credit, empty containers and unexpected entries', () => {
  const file = 'app-icon/icon.ico';
  const entry = { kind: 'app-icon', origin: 'project', credits: [PROJECT_CREDIT] };
  const wrongSize = writeIco([{ size: 16, png: new Img(16, 16).toPng() }]);
  assert.match(iconErrors(file, { ...entry, credits: [] }, wrongSize)[0], /project credit/);
  assert.match(iconErrors(file, entry, Buffer.alloc(0))[0], /empty icon/);
  assert.match(iconErrors(file, entry, wrongSize)[0], /expected entries/);
});

test('a missing master names the file', (context) => {
  const { master, directory } = fixtures(context);
  fs.unlinkSync(master(24));
  assert.throws(() => buildAppIcon(directory, {}, directory), /icon-24\.png: .*ENOENT/);
});

test('a master with incorrect dimensions names the file', (context) => {
  const { master, directory } = fixtures(context);
  new Img(16, 17).save(master(16));
  assert.throws(() => buildAppIcon(directory, {}, directory), /icon-16\.png: expected/);
});

test('a master with partial alpha names the file', (context) => {
  const { master, directory } = fixtures(context);
  const image = new Img(32, 32);
  image.set(0, 0, 20, 40, 60, 128);
  image.save(master(32));
  assert.throws(() => buildAppIcon(directory, {}, directory), /icon-32\.png: partly transparent/);
});

test('Apple rendering extends edge colours and preserves master RGB with mask alpha', () => {
  const master = new Img(4, 4);
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) master.set(x, y, 10 + x, 20 + y, 30 + x + y);
  }
  const canvas = 16;
  const image = shapeIcon(master, 2, canvas);
  const coverage = appleIconCoverage(canvas);
  assert.throws(() => shapeIcon(master, 2, 15), /whole-pixel/);
  for (let y = 0; y < canvas; y++) {
    for (let x = 0; x < canvas; x++) {
      const alpha = Math.round(coverage[y * canvas + x] * 255);
      const masterX = x < 4 ? 0 : x >= 12 ? 3 : Math.floor((x - 4) / 2);
      const masterY = y < 4 ? 0 : y >= 12 ? 3 : Math.floor((y - 4) / 2);
      assert.deepEqual(image.get(x, y), alpha ? [...master.get(masterX, masterY).slice(0, 3), alpha] : [0, 0, 0, 0]);
    }
  }
  assert.deepEqual(image.get(2, 8), master.get(0, 2));
  assert.deepEqual(image.get(13, 8), master.get(3, 2));
  assert.deepEqual(image.get(8, 2), master.get(2, 0));
  assert.deepEqual(image.get(8, 13), master.get(2, 3));
});

test('a macOS master with non-opaque pixels names the file', (context) => {
  const { master, directory } = fixtures(context);
  for (const alpha of [0, 128]) {
    const image = new Img(24, 24).fill(1, 2, 3);
    image.set(0, 0, 1, 2, 3, alpha);
    image.save(master(24, true));
    assert.throws(() => buildAppIcon(directory, {}, directory), /icon-mac-24\.png: expected a fully opaque master/);
  }
});

test('a macOS master with incorrect dimensions names the file', (context) => {
  const { master, directory } = fixtures(context);
  new Img(32, 31).fill(1, 2, 3).save(master(32, true));
  assert.throws(() => buildAppIcon(directory, {}, directory), /icon-mac-32\.png: expected/);
});

test('the ICO built from the real masters matches the ICO table', (context) => {
  const { directory } = fixtures(context);
  buildAppIcon(directory, {});
  const entries = readIco(fs.readFileSync(path.join(directory, 'app-icon/icon.ico')));
  assert.deepEqual(entries.map(({ size }) => size), ICO_SIZES.map(([canvas]) => canvas));
});
