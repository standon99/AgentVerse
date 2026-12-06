// node --test runtime/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeFrame, drawCalls, colorMapFor, withTool } from './compose.mjs';
import { GAME_ANIMATIONS, BASE_SHEET, DIRECTIONS } from './animations.mjs';

// A tiny synthetic manifest: 1 px "sprites" are enough to test order, offsets and recolour.
const fake = {
  characters: {
    directions: DIRECTIONS,
    sheet: BASE_SHEET,
    animations: GAME_ANIMATIONS,
    materials: {
      body: { base: 'light', ramps: { light: ['#101010', '#a0a0a0'], dark: ['#050505', '#505050'] } },
      cloth: { base: 'white', ramps: { white: ['#202020', '#f0f0f0'], red: ['#200000', '#f00000'] } },
      eye: { base: 'blue', ramps: { blue: ['#0000ff'], green: ['#00ff00'] } },
    },
  },
  parts: {
    body: { bodyTypes: ['male'], recolor: [{ slot: 'color_1', material: 'body', base: 'light' }], layers: [{ name: 'l1', zPos: 10, bodyTypes: ['male'], file: 'body', frames: { idle: 2, walk: 9, thrust: 8, slash: 6 } }] },
    cape: { bodyTypes: ['male'], recolor: [{ slot: 'color_1', material: 'cloth', base: 'white' }], layers: [
      { name: 'front', zPos: 110, bodyTypes: ['male'], file: 'capeFront', frames: { idle: 2, walk: 9 } },
      { name: 'back', zPos: 5, bodyTypes: ['male'], file: 'capeBack', frames: { idle: 2, walk: 9 } }] },
    shirt: { bodyTypes: ['male'], recolor: [{ slot: 'color_1', material: 'cloth', base: 'white' }], layers: [{ name: 'l1', zPos: 35, bodyTypes: ['male'], file: 'shirt', frames: { idle: 2, walk: 9, thrust: 8, slash: 6 } }] },
    rod: { bodyTypes: ['male'], recolor: [], actions: ['tool_rod'], layers: [
      { name: 'bg', zPos: 9, bodyTypes: ['male'], file: 'rodBg', custom: 'tool_rod', frames: { tool_rod: 13 } },
      { name: 'fg', zPos: 150, bodyTypes: ['male'], file: 'rodFg', custom: 'tool_rod', frames: { tool_rod: 13 } }] },
  },
};
const look = { bodyType: 'male', skin: 'dark', eyes: 'green', parts: [{ part: 'body' }, { part: 'shirt', colors: { color_1: 'red' } }, { part: 'cape' }] };

test('layers draw in zPos order; a layer below the body (zPos < 10) is behind it', () => {
  const { calls } = drawCalls(fake, look, 'idle', 's', 0);
  assert.deepEqual(calls.map((c) => c.file), ['capeBack', 'body', 'shirt', 'capeFront']);
});

test('base frames come from the packed sheet row of the base animation and direction', () => {
  const { size, calls } = drawCalls(fake, look, 'walk', 'e', 2); // walk frame 2 = base walk col 3
  assert.equal(size, 64);
  const body = calls.find((c) => c.file === 'body');
  assert.deepEqual([body.sx, body.sy, body.dx, body.dy], [3 * 64, (BASE_SHEET.animations.walk.row + 3) * 64, 0, 0]);
});

test('tool animations are 128px, body offset by 32, tool layers drawn only there', () => {
  const lk = withTool(fake, look, 'tool_rod');
  const { size, calls } = drawCalls(fake, lk, 'tool_rod', 'w', 6);
  assert.equal(size, 128);
  const body = calls.find((c) => c.file === 'body');
  assert.deepEqual([body.sx, body.sy, body.dx, body.dy], [4 * 64, (BASE_SHEET.animations.thrust.row + 1) * 64, 32, 32]);
  const fg = calls.find((c) => c.file === 'rodFg');
  assert.deepEqual([fg.sx, fg.sy, fg.dx], [6 * 128, 128, 0]);
  assert.equal(calls[0].file, 'rodBg');
  assert.equal(calls.at(-1).file, 'rodFg');
  // the cape has no thrust frames: skipped rather than drawn wrong
  assert.ok(!calls.some((c) => c.file.startsWith('cape')));
  // rod layers are not drawn while walking
  assert.ok(!drawCalls(fake, lk, 'walk', 's', 0).calls.some((c) => c.file.startsWith('rod')));
});

test('recolour: body slots follow skin, other slots follow the part entry', () => {
  const body = colorMapFor(fake, fake.parts.body, { part: 'body' }, look);
  assert.deepEqual(body, [[[16, 16, 16], [5, 5, 5]], [[160, 160, 160], [80, 80, 80]]]);
  const shirt = colorMapFor(fake, fake.parts.shirt, look.parts[1], look);
  assert.deepEqual(shirt[1], [[240, 240, 240], [240, 0, 0]]);
  assert.deepEqual(colorMapFor(fake, fake.parts.cape, { part: 'cape' }, look), []); // no colour chosen: unchanged
});

test('composeFrame blends recoloured pixels into the frame', () => {
  const px = (rgb) => ({ width: 64 * 9, height: 64 * 28, data: (() => { const d = new Uint8Array(64 * 9 * 64 * 28 * 4); const i = ((BASE_SHEET.animations.idle.row + 2) * 64 * 64 * 9 + 5) * 4; d.set([...rgb, 255], i); return d; })() });
  const images = { body: px([160, 160, 160]), shirt: { width: 1, height: 1, data: new Uint8Array(4) }, capeFront: { width: 1, height: 1, data: new Uint8Array(4) }, capeBack: { width: 1, height: 1, data: new Uint8Array(4) } };
  const out = composeFrame(fake, look, 'idle', 's', 0, (f) => images[f]);
  assert.deepEqual([...out.data.slice(5 * 4, 5 * 4 + 4)], [80, 80, 80, 255]);
});

test('unknown parts and missing body types fail loudly', () => {
  assert.throws(() => drawCalls(fake, { ...look, parts: [{ part: 'nope' }] }, 'idle', 's', 0), /unknown part/);
  assert.throws(() => drawCalls(fake, { ...look, bodyType: 'female' }, 'idle', 's', 0), /no female version/);
});

// Against the real manifest (JSON only, no images needed).
const here = path.dirname(fileURLToPath(import.meta.url));
const manifestFile = path.join(here, '..', '..', '..', 'assets', 'manifest.json');
test('every preset yields draw calls for every animation, body after behind-body layers', { skip: !fs.existsSync(manifestFile) }, () => {
  const m = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  for (const [id, p] of Object.entries(m.presets)) {
    for (const [name, a] of Object.entries(m.characters.animations)) {
      let lk = p.look;
      if (a.tool || name === 'watering') lk = withTool(m, lk, name);
      for (const d of m.characters.directions) for (let i = 0; i < a.frames.length; i++) {
        const { calls } = drawCalls(m, lk, name, d, i);
        const bodyAt = calls.findIndex((c) => c.part === m.parts['body.human']);
        assert.ok(bodyAt >= 0, `${id} ${name}: body drawn`);
        assert.ok(calls.slice(0, bodyAt).every((c) => c.z <= 10), `${id} ${name}: only behind-body layers before the body`);
      }
    }
  }
});
