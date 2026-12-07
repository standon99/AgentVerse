import { describe, expect, it } from 'vitest';
import type { PlaceableInfo } from '@agentverse/protocol';
import { areaBetween, dropTopLeft, footprintAnchor, footprintTiles, isDrawn, laysByStroke, MAX_RECT, placementFor, placementKey, rectFromDrag } from './placement-geometry.js';

const entry = (over: Partial<PlaceableInfo>): PlaceableInfo => ({
  id: 'hut',
  title: 'Hut',
  description: '',
  category: 'housing',
  custom: false,
  animal: null,
  feature: 'hut',
  ground: null,
  footprint: { w: 2, h: 2 },
  modes: ['single'],
  cost: {},
  workSeconds: 0,
  instantOnly: false,
  blocksMovement: true,
  natural: false,
  ...over,
});

describe('footprintAnchor', () => {
  it('puts the cursor on the middle of a footprint, as the simulation centres a search', () => {
    expect(footprintAnchor({ x: 10, y: 10 }, 1, 1)).toEqual({ x: 10, y: 10 });
    expect(footprintAnchor({ x: 10, y: 10 }, 2, 2)).toEqual({ x: 10, y: 10 });
    expect(footprintAnchor({ x: 10, y: 10 }, 3, 2)).toEqual({ x: 9, y: 10 });
    expect(footprintAnchor({ x: 10, y: 10 }, 4, 3)).toEqual({ x: 9, y: 9 });
  });

  it('lists the tiles of a footprint row by row', () => {
    expect(footprintTiles({ x: 1, y: 2 }, 2, 2)).toEqual([{ x: 1, y: 2 }, { x: 2, y: 2 }, { x: 1, y: 3 }, { x: 2, y: 3 }]);
  });
});

describe('rectFromDrag', () => {
  const usual = { w: 4, h: 3 };

  it('gives the usual size around the tile when there was no drag', () => {
    expect(rectFromDrag({ x: 10, y: 10 }, { x: 10, y: 10 }, usual)).toMatchObject({ at: { x: 9, y: 9 }, size: { w: 4, h: 3 } });
  });

  it('covers both corners, whichever way the drag went', () => {
    expect(rectFromDrag({ x: 5, y: 5 }, { x: 8, y: 7 }, usual)).toMatchObject({ at: { x: 5, y: 5 }, size: { w: 4, h: 3 } });
    expect(rectFromDrag({ x: 8, y: 7 }, { x: 5, y: 5 }, usual)).toMatchObject({ at: { x: 5, y: 5 }, size: { w: 4, h: 3 } });
  });

  it('cuts a long drag to the largest plot, growing from where it started', () => {
    const east = rectFromDrag({ x: 5, y: 5 }, { x: 40, y: 5 }, usual);
    expect(east).toMatchObject({ at: { x: 5, y: 5 }, size: { w: MAX_RECT, h: 2 }, clamped: true });
    const west = rectFromDrag({ x: 40, y: 5 }, { x: 5, y: 5 }, usual);
    expect(west.at.x).toBe(40 - MAX_RECT + 1);
    expect(west.size.w).toBe(MAX_RECT);
  });

  it('never gives less than the smallest plot', () => {
    expect(rectFromDrag({ x: 5, y: 5 }, { x: 6, y: 5 }, usual).size).toEqual({ w: 2, h: 2 });
  });
});

describe('placementFor', () => {
  it('asks for each way of placing in the form the simulation takes', () => {
    const wall = entry({ id: 'wall', feature: 'wall', modes: ['line', 'perimeter'], footprint: { w: 1, h: 1 } });
    expect(placementFor(wall, 'line', { x: 1, y: 1 }, { x: 5, y: 1 })).toEqual({ placeable: 'wall', from: { x: 1, y: 1 }, to: { x: 5, y: 1 } });
    expect(placementFor(wall, 'perimeter', { x: 5, y: 4 }, { x: 2, y: 1 })).toEqual({ placeable: 'wall', around: { x0: 2, y0: 1, x1: 5, y1: 4 } });
    expect(placementFor(entry({ id: 'farm_plot', footprint: { w: 4, h: 3 } }), 'rectangle', { x: 3, y: 3 }, { x: 6, y: 5 })).toEqual({ placeable: 'farm_plot', at: { x: 3, y: 3 }, size: { w: 4, h: 3 } });
    expect(placementFor(entry({ id: 'bridge' }), 'water', { x: 3, y: 3 }, { x: 9, y: 9 })).toEqual({ placeable: 'bridge', at: { x: 9, y: 9 } });
    expect(placementFor(entry({}), 'single', { x: 8, y: 8 }, { x: 8, y: 8 })).toEqual({ placeable: 'hut', at: { x: 8, y: 8 } });
  });

  it('tells equal questions from different ones', () => {
    const hut = entry({});
    expect(placementKey(placementFor(hut, 'single', { x: 1, y: 1 }, { x: 1, y: 1 }))).toBe(placementKey(placementFor(hut, 'single', { x: 9, y: 9 }, { x: 1, y: 1 })));
    expect(placementKey(placementFor(hut, 'single', { x: 1, y: 1 }, { x: 2, y: 1 }))).not.toBe(placementKey(placementFor(hut, 'single', { x: 1, y: 1 }, { x: 1, y: 1 })));
  });

  it('knows which modes are drawn by dragging', () => {
    expect(['single', 'water', 'line', 'rectangle', 'perimeter'].map((m) => isDrawn(m as 'single'))).toEqual([false, false, true, true, true]);
  });

  it('lays one-tile line pieces by stroke, but not a dam', () => {
    const wall = entry({ id: 'wall', feature: 'wall', modes: ['line', 'perimeter'], footprint: { w: 1, h: 1 } });
    const road = entry({ id: 'road', feature: null, ground: 'road', modes: ['line'], footprint: { w: 1, h: 1 } });
    const dam = entry({ id: 'dam', feature: 'dam', modes: ['line'], footprint: { w: 1, h: 1 } });
    expect(laysByStroke(wall, 'line')).toBe(true);
    expect(laysByStroke(road, 'line')).toBe(true);
    expect(laysByStroke(dam, 'line')).toBe(false);
    expect(laysByStroke(wall, 'perimeter')).toBe(false);
  });
});

describe('dropTopLeft', () => {
  it('keeps the grip: a building picked up by its far corner lands with that corner under the cursor', () => {
    expect(dropTopLeft({ x: 20, y: 20 }, { x: 3, y: 2 })).toEqual({ x: 17, y: 18 });
  });

  it('orders the corners of an area', () => {
    expect(areaBetween({ x: 9, y: 2 }, { x: 4, y: 7 })).toEqual({ x0: 4, y0: 2, x1: 9, y1: 7 });
  });
});
