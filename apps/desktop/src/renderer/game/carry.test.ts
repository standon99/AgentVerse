import { describe, expect, it } from 'vitest';
import type { WorldView } from '@agent-village/protocol';
import { anchorAttention, ATTENTION_TUNING, freshAttention, updateAttention } from './attention.js';
import { canDropOn, dropTargetAt, EDGE_MARGIN, edgeScroll, freeTileBeside } from './carry.js';
import { WorldState } from './world-state.js';

const view: WorldView = {
  seed: '1',
  width: 5,
  height: 3,
  timeMs: 0,
  dayPhase: 'day',
    weather: 'clear',
    weatherHeld: false,
    mode: 'creative',
    resources: { wood: 0, stone: 0 },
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

describe('dropTargetAt', () => {
  // A body box around feet at (100, 100) spans x 89..111 and y 54..100.
  const mia = { id: 'mia', feet: { x: 100, y: 100 }, placed: true };
  const otto = { id: 'otto', feet: { x: 100, y: 110 }, placed: true };

  it('is the villager whose body box holds the pointer, edges included', () => {
    expect(dropTargetAt({ x: 100, y: 80 }, [mia], 'carried')).toBe('mia');
    expect(dropTargetAt({ x: 89, y: 54 }, [mia], 'carried')).toBe('mia');
    expect(dropTargetAt({ x: 111, y: 100 }, [mia], 'carried')).toBe('mia');
  });

  it('is nobody when the pointer is outside every box', () => {
    expect(dropTargetAt({ x: 88, y: 80 }, [mia], 'carried')).toBeUndefined();
    expect(dropTargetAt({ x: 100, y: 101 }, [mia], 'carried')).toBeUndefined();
    expect(dropTargetAt({ x: 100, y: 53 }, [mia], 'carried')).toBeUndefined();
    expect(dropTargetAt({ x: 100, y: 80 }, [], 'carried')).toBeUndefined();
  });

  it('is never the carried villager, even when the pointer is right on it', () => {
    expect(dropTargetAt({ x: 100, y: 80 }, [mia], 'mia')).toBeUndefined();
    expect(dropTargetAt({ x: 100, y: 80 }, [mia, otto], 'mia')).toBe('otto');
  });

  it('ignores a villager that has no place in the world yet', () => {
    expect(dropTargetAt({ x: 100, y: 80 }, [{ ...mia, placed: false }], 'carried')).toBeUndefined();
    expect(dropTargetAt({ x: 100, y: 90 }, [otto, { ...mia, placed: false }], 'carried')).toBe('otto');
  });

  it('prefers the villager drawn in front, whatever the order they are listed in', () => {
    expect(dropTargetAt({ x: 100, y: 90 }, [mia, otto], 'carried')).toBe('otto');
    expect(dropTargetAt({ x: 100, y: 90 }, [otto, mia], 'carried')).toBe('otto');
    // Above Otto's box but inside Mia's? Otto's box starts at y 64, Mia's at 54.
    expect(dropTargetAt({ x: 100, y: 60 }, [otto, mia], 'carried')).toBe('mia');
  });
});

describe('freeTileBeside', () => {
  const target = { x: 5, y: 5 };
  const all = (): boolean => true;

  it('picks the free tile touching the target that is nearest the hand', () => {
    expect(freeTileBeside(target, { x: 9, y: 5 }, all)).toEqual({ x: 6, y: 5 });
    expect(freeTileBeside(target, { x: 5, y: 0 }, all)).toEqual({ x: 5, y: 4 });
    expect(freeTileBeside(target, { x: 0, y: 0 }, all)).toEqual({ x: 4, y: 4 });
  });

  it('never picks the target tile itself, and skips tiles that are not free', () => {
    const taken = new Set(['6,5', '6,4', '6,6']);
    const free = (tile: { x: number; y: number }): boolean => !taken.has(`${tile.x},${tile.y}`);
    const chosen = freeTileBeside(target, { x: 9, y: 5 }, free);
    expect(chosen).not.toEqual(target);
    expect(chosen?.x).toBe(5);
    expect(chosen?.y === 4 || chosen?.y === 6).toBe(true);
  });

  it('looks one ring further out only when the whole first ring is taken', () => {
    const ringOne = (tile: { x: number; y: number }): boolean => Math.max(Math.abs(tile.x - 5), Math.abs(tile.y - 5)) !== 1;
    expect(freeTileBeside(target, { x: 9, y: 5 }, ringOne)).toEqual({ x: 7, y: 5 });
    expect(freeTileBeside(target, { x: 9, y: 5 }, () => false)).toBeUndefined();
    expect(freeTileBeside(target, { x: 9, y: 5 }, ringOne, 1)).toBeUndefined();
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
