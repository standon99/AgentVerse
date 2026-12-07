import type { Facing } from '@agentverse/protocol';
import { expect, it } from 'vitest';
import { cargoLayout } from './cargo-layout.js';
import { VillagerMotion } from './villager-motion.js';

const cases: [Facing, number, number, number, boolean][] = [
  ['n', 64, 96, 0, false], ['ne', 32, 96, 3, false], ['e', 32, 64, 3, false], ['se', 32, 32, 3, false],
  ['s', 64, 32, 2, false], ['sw', 96, 32, 1, true], ['w', 96, 64, 1, true], ['nw', 96, 96, 1, true],
];
it.each(cases)('places bag and cart for %s', (facing, x, y, row, flip) => {
  const feet = { x: 64, y: 64 };
  const walk = cargoLayout(feet, facing, true, 2);
  expect(walk.cart).toEqual({ x, y, flip });
  expect(walk.bag).toEqual({ x: row === 3 ? 47 : row === 1 ? 69 : 74, y: 33, row });
  expect(cargoLayout(feet, facing, true, 0).bag.y).toBe(34);
  expect(cargoLayout(feet, facing, false, 2).bag.y).toBe(52);
});

it('follows the previous segment at a right-angle turn', () => {
  const motion = new VillagerMotion(2, 2, 'e', {
    from: { x: 2, y: 2 }, startMs: 0, steps: [{ x: 3, y: 2, atMs: 600 }, { x: 3, y: 3, atMs: 1200 }],
  });
  expect(motion.trail(900, { x: 2, y: 2 })).toEqual({ x: 2.5, y: 2 });
});
