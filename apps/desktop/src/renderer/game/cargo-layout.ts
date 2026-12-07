import type { Facing } from '@agentverse/protocol';
import { directionOf } from './villager-animator.js';
import { TILE_PX, type Vec2 } from './world-geometry.js';

const STEPS: Readonly<Record<Facing, readonly [number, number]>> = {
  n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1],
  s: [0, 1], sw: [-1, 1], w: [-1, 0], nw: [-1, -1],
};

export function cargoLayout(feet: Vec2, facing: Facing, walking: boolean, frame: number, trail?: Vec2) {
  const direction = directionOf(facing);
  const bagX = direction === 'e' ? -17 : direction === 'w' ? 5 : 10;
  const bob = walking && frame % 4 >= 2 ? 1 : 0;
  const [dx, dy] = STEPS[facing];
  const cart = trail ?? { x: feet.x - dx * TILE_PX, y: feet.y - dy * TILE_PX };
  return {
    bag: { x: feet.x + bagX, y: feet.y - (walking ? 30 : 12) - bob, row: ['n', 'w', 's', 'e'].indexOf(direction) },
    cart: { ...cart, flip: cart.x > feet.x },
  };
}
