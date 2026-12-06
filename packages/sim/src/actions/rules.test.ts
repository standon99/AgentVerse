import { expect, it } from 'vitest';
import { sketchWorld } from '../testing/sketch-world.js';

it('plantable refuses to cover a road and accepts a tile five rows south', () => {
  const world = sketchWorld({ rows: ['..#..', '.....', '.....', '.....', '.....', '.....'], villagers: { mia: [1, 4] } });
  const plant = (y: number) => world.submitIntent({
    villagerId: 'mia', actionId: 'plant_sapling', source: 'user', target: { type: 'tile', x: 2, y },
  });
  expect(plant(4)).toMatchObject({ accepted: false, reason: expect.stringContaining('a tree at 2,4 would grow over the road at 2,0') });
  expect(plant(5)).toMatchObject({ accepted: true });
});
