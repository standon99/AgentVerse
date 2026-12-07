import { describe, expect, it } from 'vitest';
import { extendStroke, startStroke, tilesBetween } from './ground-stroke.js';

const text = (tiles: readonly { x: number; y: number }[]): string => tiles.map((t) => `${t.x},${t.y}`).join(' ');

describe('joining pointer samples into a line of tiles', () => {
  it('is the one tile when both ends are the same', () => {
    expect(text(tilesBetween({ x: 3, y: 4 }, { x: 3, y: 4 }))).toBe('3,4');
  });

  it('runs along a row or a column, both ends included, in either direction', () => {
    expect(text(tilesBetween({ x: 1, y: 2 }, { x: 5, y: 2 }))).toBe('1,2 2,2 3,2 4,2 5,2');
    expect(text(tilesBetween({ x: 5, y: 2 }, { x: 1, y: 2 }))).toBe('5,2 4,2 3,2 2,2 1,2');
    expect(text(tilesBetween({ x: 2, y: 5 }, { x: 2, y: 3 }))).toBe('2,5 2,4 2,3');
  });

  it('steps along a diagonal one tile at a time', () => {
    expect(text(tilesBetween({ x: 0, y: 0 }, { x: 3, y: 3 }))).toBe('0,0 1,1 2,2 3,3');
    expect(text(tilesBetween({ x: 3, y: 0 }, { x: 0, y: 3 }))).toBe('3,0 2,1 1,2 0,3');
  });

  it('leaves no gap on any slope: each step moves at most one tile either way, and it ends where asked', () => {
    const ends = [
      { x: 9, y: 2 },
      { x: -7, y: 5 },
      { x: 2, y: -11 },
      { x: -4, y: -4 },
      { x: 13, y: 13 },
    ];
    for (const to of ends) {
      const line = tilesBetween({ x: 0, y: 0 }, to);
      expect(line.length).toBe(Math.max(Math.abs(to.x), Math.abs(to.y)) + 1);
      expect(line[line.length - 1]).toEqual(to);
      line.slice(1).forEach((tile, i) => {
        const before = line[i] as { x: number; y: number };
        expect(Math.max(Math.abs(tile.x - before.x), Math.abs(tile.y - before.y)), `step ${i} of the line to ${to.x},${to.y}`).toBe(1);
      });
    }
  });
});

describe('a painting stroke', () => {
  it('starts with its first tile', () => {
    const { stroke, tiles } = startStroke({ x: 2, y: 2 });
    expect(text(tiles)).toBe('2,2');
    expect(stroke.last).toEqual({ x: 2, y: 2 });
  });

  it('adds only the tiles it has not painted, joining each sample to the one before', () => {
    const { stroke } = startStroke({ x: 0, y: 0 });
    expect(text(extendStroke(stroke, { x: 3, y: 0 }))).toBe('1,0 2,0 3,0');
    expect(text(extendStroke(stroke, { x: 3, y: 2 }))).toBe('3,1 3,2');
  });

  it('paints a tile once however often the pointer crosses it', () => {
    const { stroke } = startStroke({ x: 0, y: 0 });
    extendStroke(stroke, { x: 2, y: 0 });
    expect(text(extendStroke(stroke, { x: 0, y: 0 }))).toBe('');
    expect(text(extendStroke(stroke, { x: 0, y: 1 }))).toBe('0,1');
  });

  it('adds nothing while the pointer stays on the same tile', () => {
    const { stroke } = startStroke({ x: 4, y: 4 });
    expect(extendStroke(stroke, { x: 4, y: 4 })).toEqual([]);
  });
});
