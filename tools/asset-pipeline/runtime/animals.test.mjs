import { test } from 'node:test';
import assert from 'node:assert/strict';
import { animalFrame, animalPlacement, animalShadow, pickVariant, facing, stripFrame } from './animals.mjs';

const hen = {
  frameSize: [24, 24], anchor: [12, 21], sortY: 21, directions: ['n', 'w', 's', 'e'], columns: 7,
  animations: { walk: { columns: [0, 1, 2, 3], frameMs: 110, loop: true }, idle: { columns: [4, 5], frameMs: 650, loop: true }, graze: { columns: [6], frameMs: 1000, loop: false } },
  variants: { white: { file: 'world/animals/chicken.white.png' }, brown: { file: 'world/animals/chicken.brown.png' } },
  defaultVariant: 'white',
  shadow: { file: 'world/animals/chicken.shadow.png', frameSize: [24, 24], anchor: [12, 21], rows: ['n', 'w', 's', 'e'] },
};

test('walk frames loop by time, row is the direction', () => {
  assert.deepEqual(animalFrame(hen, 'walk', 'n', 0), { file: 'world/animals/chicken.white.png', sx: 0, sy: 0, w: 24, h: 24, frame: 0 });
  assert.equal(animalFrame(hen, 'walk', 'w', 110).sx, 24);
  assert.equal(animalFrame(hen, 'walk', 'w', 110).sy, 24);
  assert.equal(animalFrame(hen, 'walk', 'e', 4 * 110 + 5).frame, 0); // wrapped
  assert.equal(animalFrame(hen, 'walk', 's', 3 * 110).sx, 3 * 24);
});

test('idle starts at its own columns; one-shot animations hold the last frame', () => {
  assert.equal(animalFrame(hen, 'idle', 's', 0).sx, 4 * 24);
  assert.equal(animalFrame(hen, 'idle', 's', 700).sx, 5 * 24);
  assert.equal(animalFrame(hen, 'graze', 's', 99999).sx, 6 * 24);
});

test('variants choose the sheet; unknown names throw', () => {
  assert.equal(animalFrame(hen, 'walk', 's', 0, 'brown').file, 'world/animals/chicken.brown.png');
  assert.throws(() => animalFrame(hen, 'walk', 's', 0, 'blue'));
  assert.throws(() => animalFrame(hen, 'fly', 's', 0));
  assert.throws(() => animalFrame(hen, 'walk', 'x', 0));
});

test('placement puts the anchor on the ground point; shadow row follows direction', () => {
  assert.deepEqual(animalPlacement(hen, 100, 200), { left: 88, top: 179, sortKey: 200 });
  assert.deepEqual(animalShadow(hen, 'e'), { file: 'world/animals/chicken.shadow.png', sx: 0, sy: 72, w: 24, h: 24 });
});

test('variant pick is stable and stays within the allowed list', () => {
  const a = pickVariant(hen, 'hen-7'), b = pickVariant(hen, 'hen-7');
  assert.equal(a, b);
  assert.ok(['white', 'brown'].includes(a));
  assert.equal(pickVariant(hen, 'anything', ['brown']), 'brown');
  const seen = new Set(Array.from({ length: 40 }, (_, i) => pickVariant(hen, `hen-${i}`)));
  assert.equal(seen.size, 2);
});

test('facing from movement', () => {
  assert.equal(facing(-3, 1), 'w');
  assert.equal(facing(2, 2), 'e');
  assert.equal(facing(0, -1), 'n');
  assert.equal(facing(0, 0, 'w'), 'w');
});

test('strip frames for animated props', () => {
  const fountain = { frames: 3, frameSize: [64, 96], frameMs: 160 };
  assert.equal(stripFrame(fountain, 0).sx, 0);
  assert.equal(stripFrame(fountain, 170).sx, 64);
  assert.equal(stripFrame(fountain, 3 * 160).sx, 0);
});
