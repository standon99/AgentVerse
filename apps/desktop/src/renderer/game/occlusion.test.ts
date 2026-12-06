import { expect, it } from 'vitest';
import { approach, hidesVillager, type Cover } from './occlusion.js';

const tree: Cover = { left: 0, top: 0, right: 60, bottom: 80, sortY: 75 };

it.each([
  [30, 60, true],
  [30, 74, true],
  [30, 75, false],
  [-4, 60, true],
  [-5, 60, false],
  [64, 60, true],
  [65, 60, false],
  [30, 6, true],
  [30, 5, false],
  [30, -1, false],
])('checks body overlap and sort line at (%i, %i)', (x, y, expected) => {
  expect(hidesVillager(tree, { x, y })).toBe(expected);
});

it('ignores the bottom 20 pixels and uses a 44-pixel-tall body', () => {
  const cover = { ...tree, sortY: 115 };
  expect(hidesVillager(cover, { x: 30, y: 98 })).toBe(true);
  expect(hidesVillager(cover, { x: 30, y: 99 })).toBe(false);
  expect(hidesVillager(cover, { x: 30, y: 104 })).toBe(false);
});

it('approaches from either side and clamps at the target', () => {
  const rate = 0.55 / 150;
  expect(approach(1, 0.45, 75, rate)).toBeCloseTo(0.725);
  expect(approach(0.45, 1, 75, rate)).toBeCloseTo(0.725);
  expect(approach(1, 0.45, 150, rate)).toBe(0.45);
  expect(approach(0.45, 1, 200, rate)).toBe(1);
  expect(approach(1, 0.45, 0, rate)).toBe(1);
  expect(approach(0.45, 0.45, 20, rate)).toBe(0.45);
});
