import { describe, expect, it } from 'vitest';
import { sketchWorld } from '../testing/sketch-world.js';
import { crownTiles, treeAdvice, treeRoomView, treeSpotsCoveringTile, whatTreeWouldCover } from './tree-room.js';

describe('tree room', () => {
  it('covers fourteen tiles, nearest row first and then center, west and east', () => {
    expect(crownTiles(3, 5)).toEqual([
      { x: 2, y: 5 }, { x: 4, y: 5 },
      { x: 3, y: 4 }, { x: 2, y: 4 }, { x: 4, y: 4 },
      { x: 3, y: 3 }, { x: 2, y: 3 }, { x: 4, y: 3 },
      { x: 3, y: 2 }, { x: 2, y: 2 }, { x: 4, y: 2 },
      { x: 3, y: 1 }, { x: 2, y: 1 }, { x: 4, y: 1 },
    ]);
  });

  it('reaches four rows north and one column to each side', () => {
    const world = sketchWorld({ rows: ['.....', '..#..', '.....', '.....', '.....', '.....', '.....'] });
    const view = treeRoomView(world.map, world.kinds);
    const road = { x: 2, y: 1, label: 'the road' };
    for (const y of [2, 3, 4, 5]) expect(whatTreeWouldCover(view, 2, y)).toEqual(road);
    for (const x of [1, 3]) expect(whatTreeWouldCover(view, x, 1)).toEqual(road);
    for (const [x, y] of [[2, 0], [2, 6], [0, 1], [4, 1]] as const) {
      expect(whatTreeWouldCover(view, x, y)).toBeNull();
    }
  });

  it('counts building footprint tiles, bridges and sites but ignores natural features', () => {
    const world = sketchWorld({ rows: ['h..B...oT..', '...........', '...........', '...........'], mode: 'survival' });
    expect(world.place({ placeable: 'hut', at: { x: 5, y: 0 }, source: 'director' })).toMatchObject({ accepted: true });
    const view = treeRoomView(world.map, world.kinds);
    expect(whatTreeWouldCover(view, 2, 2)).toEqual({ x: 1, y: 1, label: 'the hut' });
    expect(whatTreeWouldCover(view, 3, 1)).toEqual({ x: 3, y: 0, label: 'the bridge' });
    expect(whatTreeWouldCover(view, 6, 2)).toEqual({ x: 6, y: 1, label: 'the construction site' });
    expect(whatTreeWouldCover(view, 8, 1)).toBeNull();
  });

  it('words what a tree would grow over as advice, and says nothing when there is room', () => {
    const world = sketchWorld({ rows: ['.#..h.', '......', '......', '......', '......', '......'] });
    const view = treeRoomView(world.map, world.kinds);
    expect(treeAdvice(view, 1, 1)).toBe('A tree here will grow over the road at 1,0.');
    expect(treeAdvice(view, 4, 3)).toBe('A tree here will grow over the hut at 4,1.');
    expect(treeAdvice(view, 1, 0)).toBeNull();
    expect(treeAdvice(view, 0, 5)).toBeNull();
  });

  it('inspects only in-bounds tiles', () => {
    const view = {
      inBounds: (x: number, y: number) => x === 1 && y === 0,
      groundAt: (x: number, y: number) => {
        expect({ x, y }).toEqual({ x: 1, y: 0 });
        return 'grass';
      },
      featureAt: () => undefined,
      featureKind: () => undefined,
    };
    expect(whatTreeWouldCover(view, 0, 0)).toBeNull();
  });

  it('finds exactly the trunk positions whose crowns include each tile', () => {
    for (let y = -2; y <= 2; y++) {
      for (let x = -2; x <= 2; x++) {
        const expected = [];
        for (let trunkY = y - 5; trunkY <= y + 5; trunkY++) {
          for (let trunkX = x - 2; trunkX <= x + 2; trunkX++) {
            if (crownTiles(trunkX, trunkY).some((tile) => tile.x === x && tile.y === y)) {
              expected.push({ x: trunkX, y: trunkY });
            }
          }
        }
        expect(treeSpotsCoveringTile(x, y)).toHaveLength(expected.length);
        expect(treeSpotsCoveringTile(x, y)).toEqual(expect.arrayContaining(expected));
      }
    }
  });
});
