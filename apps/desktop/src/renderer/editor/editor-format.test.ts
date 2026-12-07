import { describe, expect, it } from 'vitest';
import type { PlaceableInfo } from '@agent-village/protocol';
import { cannotCover, shortfallText, isCreativeOnly, describePreview, formatAdvice, formatCost, formatFootprint, formatWork, groupEntries, groupOf } from './editor-format.js';

const hut: PlaceableInfo = {
  id: 'hut',
  title: 'Hut',
  description: 'A home',
  category: 'housing',
  custom: false,
  feature: 'hut',
  ground: null,
  animal: null,
  footprint: { w: 2, h: 2 },
  modes: ['single'],
  cost: { wood: 6, stone: 2 },
  workSeconds: 40,
  instantOnly: false,
  blocksMovement: true,
  natural: false,
};

describe('formatting', () => {
  it('writes costs, footprints and work', () => {
    expect(formatCost({ wood: 6, stone: 2 })).toBe('6 wood, 2 stone');
    expect(formatCost({})).toBe('free');
    expect(formatCost({ wood: 0 })).toBe('free');
    expect(formatFootprint(hut)).toBe('2×2');
    expect(formatFootprint({ ...hut, footprint: { w: 1, h: 1 }, modes: ['line'] })).toBe('per tile');
    expect(formatFootprint({ ...hut, footprint: { w: 1, h: 1 } })).toBe('1×1');
    expect(formatWork(40)).toBe('about 40 s');
    expect(formatWork(300)).toBe('about 5 min');
  });
});

describe('formatAdvice', () => {
  it('shows nothing when there is no advice', () => {
    expect(formatAdvice(undefined)).toBe('');
    expect(formatAdvice([])).toBe('');
  });

  it('returns one sentence as it is', () => {
    expect(formatAdvice(['Find a road.'])).toBe('Find a road.');
  });

  it('counts the sentences after the first', () => {
    expect(formatAdvice(['Find a road.', 'Leave room.'])).toBe('Find a road. (and 1 more)');
    expect(formatAdvice(['Find a road.', 'Leave room.', 'Stay dry.'])).toBe('Find a road. (and 2 more)');
  });
});

describe('palette groups', () => {
  it('puts custom kinds under My things whatever their category, and keeps that group when empty', () => {
    const flag: PlaceableInfo = { ...hut, id: 'custom:flag', title: 'Flag', custom: true, category: 'decoration' };
    const groups = groupEntries([hut, flag]);
    expect(groupOf(flag)).toBe('custom');
    expect(groups.map((g) => g.title)).toEqual(['My things', 'Infrastructure', 'Farming', 'Housing', 'Decoration', 'Animals', 'Nature', 'Ground']);
    expect(groups[0]?.entries.map((e) => e.id)).toEqual(['custom:flag']);
    expect(groups.find((g) => g.id === 'decoration')?.entries).toEqual([]);
    expect(groupEntries([hut])[0]?.entries).toEqual([]);
  });
});

describe('describePreview', () => {
  const ok = { ok: true as const, tiles: [{ x: 0, y: 0 }], tileKinds: ['hut'], cost: { wood: 6, stone: 2 }, workSeconds: 40, summary: '' };

  it('says how it will be built, and what that costs', () => {
    expect(describePreview(hut, ok, 'creative')).toBe('Hut. Cost: 6 wood, 2 stone. Appears at once.');
    expect(describePreview(hut, ok, 'survival')).toBe('Hut. Cost: 6 wood, 2 stone. Villagers build it, about 40 s of work.');
  });

  it('counts the tiles of a run and plants nature without a cost', () => {
    const road: PlaceableInfo = { ...hut, id: 'road', title: 'Road', modes: ['line'], footprint: { w: 1, h: 1 }, cost: {} };
    expect(describePreview(road, { ...ok, tiles: [{ x: 0, y: 0 }, { x: 1, y: 0 }], tileKinds: [null, null], cost: {} }, 'creative')).toBe('Road, 2 tiles. Cost: free. Appears at once.');
    const tree: PlaceableInfo = { ...hut, id: 'tree', title: 'Tree', natural: true, instantOnly: true, cost: {} };
    expect(describePreview(tree, ok, 'survival')).toBe('Tree. Click to plant it.');
  });
});

it('marks material shortfalls in Survival while still describing how the site can be placed', () => {
  const have = { wood: 6, stone: 0 };
  expect(cannotCover(hut, 'survival', have)).toBe(true);
  expect(cannotCover(hut, 'survival', { wood: 6, stone: 2 })).toBe(false);
  expect(cannotCover(hut, 'creative', have)).toBe(false);
  expect(shortfallText({ wood: 6, stone: 6 }, have)).toBe('Needs 6 more stone');
  for (const group of ['nature', 'animals', 'ground'] as const) {
    expect(isCreativeOnly(group, 'survival')).toBe(true);
    expect(isCreativeOnly(group, 'creative')).toBe(false);
  }
});
