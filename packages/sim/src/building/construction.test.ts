import { expect, it } from 'vitest';
import { runUntil, sketchWorld } from '../testing/sketch-world.js';
import type { World } from '../world.js';
import { treeSpotsCoveringTile } from '../world/tree-room.js';
import type { PlacementRequest } from './placement-planner.js';

const roadTile = { x: 3, y: 1 };
const road = { placeable: 'road', from: roadTile, to: roadTile, source: 'user' } as const;

function finish(world: World, request: PlacementRequest): void {
  const result = world.place(request);
  expect(result).toMatchObject({ accepted: true });
  if (result.accepted) world.completeConstructionNow(result.placementId);
}

it('finishing a road clears all fourteen crown positions in order as natural change', () => {
  const world = sketchWorld({ rows: [
    '.......', '..T.t..', '..Tt,..', '..,Tt..', '..t,T..', '..Tt,..', '...T...',
  ] });
  const removed: { x: number; y: number }[] = [];
  world.on((event) => {
    if (event.type !== 'featureChanged' || event.after !== null || event.before?.kind === 'construction_site') return;
    expect(event.by).toBe('world');
    removed.push({ x: event.x, y: event.y });
  });
  finish(world, road);
  expect(world.map.groundAt(3, 1)).toBe('road');
  expect(removed).toEqual(treeSpotsCoveringTile(3, 1));
  expect(world.features()).toMatchObject([{ kind: 'tree', x: 3, y: 6 }]);
});

it.each([
  ['road', road],
  ['hut', { placeable: 'hut', at: roadTile, source: 'user' } as const],
])('finishing a %s keeps user trees, protected trees, rocks and bushes', (_kind, request) => {
  const world = sketchWorld({ rows: [
    '........', '..T..t..', '..T.....', '..o,....', '..b.....', '..t.,...', '..T..T..', '...T....',
  ] });
  expect(world.applyUserEdit({ type: 'placeFeature', x: 3, y: 4, kind: 'tree' })).toMatchObject({ ok: true });
  world.applyUserEdit({ type: 'protectZone', id: 'grove', label: 'Grove', rect: { x0: 2, y0: 2, x1: 2, y1: 2 } });
  const kept = [[2, 2], [2, 3], [3, 4], [2, 4], [3, 7]] as const;
  const preserved = kept.map(([x, y]) => world.map.featureAt(x, y));
  expect(preserved.every((feature) => feature !== undefined)).toBe(true);
  finish(world, request);
  expect(kept.map(([x, y]) => world.map.featureAt(x, y))).toEqual(preserved);
  expect(world.map.featureAt(2, 1)).toBeUndefined();
  expect(world.map.featureAt(2, 5)).toBeUndefined();
  if (request.placeable === 'hut') {
    expect(world.map.featureAt(3, 1)).toMatchObject({ kind: 'hut', w: 2, h: 2 });
    for (const [x, y] of [[5, 1], [2, 6], [5, 6], [3, 3], [4, 5]] as const) {
      expect(world.map.featureAt(x, y)).toBeUndefined();
    }
  }
});

it('finishing a farm plot leaves the trees around it', () => {
  const world = sketchWorld({ rows: ['......', '.T..t.', '......', '..T,..', '......'] });
  const before = world.features();
  finish(world, { placeable: 'farm_plot', at: { x: 2, y: 1 }, size: { w: 2, h: 2 }, source: 'user' });
  expect(world.map.groundAt(2, 1)).toBe('tilled_soil');
  expect(world.features()).toEqual(before);
});

it('a villager can continue after a finished road clears the tree they are chopping', () => {
  const world = sketchWorld({ rows: ['.......', '.......', '...T...', '.......'], villagers: { mia: [4, 2] } });
  expect(world.submitIntent({
    villagerId: 'mia', actionId: 'chop_tree', source: 'user', target: { type: 'tile', x: 3, y: 2 },
  })).toMatchObject({ accepted: true });
  runUntil(world, () => world.villager('mia')?.task?.phase === 'performing');
  finish(world, road);
  expect(world.map.featureAt(3, 2)).toBeUndefined();
  expect(() => world.step(100)).not.toThrow();
  expect(world.villager('mia')?.task).toBeNull();
  expect(world.villager('mia')?.inventory['wood'] ?? 0).toBe(0);
});
