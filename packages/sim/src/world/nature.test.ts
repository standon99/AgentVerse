import { expect, it } from 'vitest';
import { sketchWorld } from '../testing/sketch-world.js';
import { World } from '../world.js';
import { treeRoomView, whatTreeWouldCover } from './tree-room.js';

const MINUTE = 60_000;

it('mature trees seed only where their saplings have room to grow', () => {
  const world = sketchWorld({ seed: 42, rows: [
    'T.T.T.T.T', '.T.T.T.T.', '#########', 'T.T.T.T.T', '.........', 'T.T.T.T.T',
    '.........', 'T.T.T.T.T', '.........', 'T.T.T.T.T',
  ] });
  const view = treeRoomView(world.map, world.kinds);
  let saplings = 0;
  world.on((event) => {
    if (event.type !== 'featureChanged' || event.after?.kind !== 'sapling') return;
    saplings++;
    expect(whatTreeWouldCover(view, event.x, event.y)).toBeNull();
  });
  for (let minute = 0; minute < 180; minute++) world.step(MINUTE);
  expect(saplings).toBeGreaterThan(0);
});

it('a stump resprouts only with room for a tree', () => {
  function stumpWorld(road: boolean): World {
    const snapshot = sketchWorld({ seed: 1, rows: [road ? '..#..' : '.....', '.....', '..%..'] }).snapshot();
    return World.restore({
      ...snapshot,
      treeTarget: 1,
      features: snapshot.features.map((feature) => ({ ...feature, changeAtMs: MINUTE })),
    });
  }

  const blocked = stumpWorld(true);
  const open = stumpWorld(false);
  blocked.step(MINUTE);
  open.step(MINUTE);
  expect(blocked.map.featureAt(2, 2)).toBeUndefined();
  expect(open.map.featureAt(2, 2)?.kind).toBe('sapling');
});
