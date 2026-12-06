import { describe, expect, it } from 'vitest';
import type { WorldView } from '@agent-village/protocol';
import { anchorAttention, ATTENTION_TUNING, freshAttention, updateAttention } from './attention.js';
import { canDropOn, EDGE_MARGIN, edgeScroll } from './carry.js';
import { WorldState } from './world-state.js';

const view: WorldView = {
  seed: '1',
  width: 5,
  height: 3,
  timeMs: 0,
  dayPhase: 'day',
    weather: 'clear',
    weatherHeld: false,
  ground: Array.from({ length: 15 }, () => 'grass'),
  water: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  features: [
    { id: 'f1', kind: 'tree', x: 1, y: 1 },
    { id: 'f2', kind: 'flowers', x: 2, y: 1 },
  ],
  animals: [],
  villagers: [
    { id: 'mia', name: 'Mia', x: 0, y: 0, facing: 's', movement: null, action: null, task: null, busy: false, held: true },
    { id: 'otto', name: 'Otto', x: 3, y: 2, facing: 's', movement: null, action: null, task: null, busy: false, held: false },
  ],
  featureKinds: [
    { id: 'tree', label: 'tree', tags: [], blocksMovement: true },
    { id: 'flowers', label: 'flowers', tags: [], blocksMovement: false },
  ],
  centre: { x: 2, y: 1 },
};

describe('canDropOn', () => {
  const world = new WorldState(() => 0);
  world.load(view);

  it('accepts open dry ground, walkable features and the tile it came from', () => {
    expect(canDropOn(world, 'mia', { x: 2, y: 2 })).toBe(true);
    expect(canDropOn(world, 'mia', { x: 2, y: 1 })).toBe(true);
    expect(canDropOn(world, 'mia', { x: 0, y: 0 })).toBe(true);
  });

  it('refuses blocking features, water, other villagers and the map edge', () => {
    expect(canDropOn(world, 'mia', { x: 1, y: 1 })).toBe(false);
    expect(canDropOn(world, 'mia', { x: 4, y: 0 })).toBe(false);
    expect(canDropOn(world, 'mia', { x: 3, y: 2 })).toBe(false);
    expect(canDropOn(world, 'mia', { x: 5, y: 0 })).toBe(false);
  });
});

describe('edgeScroll', () => {
  const viewport = { width: 800, height: 600 };

  it('does nothing away from the edges and speeds up towards them', () => {
    expect(edgeScroll({ x: 400, y: 300 }, viewport, 16)).toEqual({ dx: 0, dy: 0 });
    const near = edgeScroll({ x: 800 - EDGE_MARGIN / 2, y: 300 }, viewport, 16);
    const edge = edgeScroll({ x: 799, y: 300 }, viewport, 16);
    expect(near.dx).toBeGreaterThan(0);
    expect(edge.dx).toBeGreaterThan(near.dx);
    expect(edgeScroll({ x: 400, y: 2 }, viewport, 16).dy).toBeLessThan(0);
  });
});

describe('anchorAttention', () => {
  it('keeps a dropped villager where it was put until the cursor moves far away', () => {
    const state = freshAttention();
    updateAttention(state, { villager: { x: 0, y: 0 }, moving: false, cursor: { x: 2, y: 0 }, mapWidth: 40, mapHeight: 30, now: 0, simNow: 0 });
    anchorAttention(state, { x: 10, y: 10 });
    const input = { villager: { x: 10, y: 10 }, moving: false, mapWidth: 40, mapHeight: 30, simNow: 0 };
    expect(updateAttention(state, { ...input, cursor: { x: 14, y: 10 }, now: 10_000 })).toBeUndefined();
    expect(state.hopStartMs).toBeNull(); // no second hop
    const far = 10 + ATTENTION_TUNING.anchoredTiles + 3;
    expect(updateAttention(state, { ...input, cursor: { x: far, y: 10 }, now: 20_000 })).toEqual({ x: far - 1, y: 10 });
    expect(state.anchored).toBe(false);
  });
});
