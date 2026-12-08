import { describe, expect, it } from 'vitest';
import type { FeatureKindInfo } from '@agentverse/protocol';
import { animalWorldActions, groundWorldActions, LEISURE_ACTIONS, MENU_LIMIT, villagerMenuEntries } from './world-actions.js';

const kind = (id: string, tags: string[]): FeatureKindInfo => ({ id, label: id, tags, blocksMovement: false });
const on = (k: FeatureKindInfo) => groundWorldActions({ x: 3, y: 4, water: 0, feature: { id: 'f1', kind: k.id, x: 3, y: 4 }, kind: k });

describe('right-click menus for the new places', () => {
  it('offers reading on a tree, sitting on a bench, drawing at a well and mining at a quarry', () => {
    expect(on(kind('tree', ['tree', 'choppable', 'shade'])).map((e) => [e.label, e.request.actionId])).toEqual(expect.arrayContaining([['Read here', 'read'], ['Chop this tree', 'chop_tree']]));
    expect(on(kind('bench', ['built', 'seat'])).map((e) => [e.label, e.request.actionId])).toEqual([['Sit here', 'sit_bench']]);
    expect(on(kind('campfire', ['built', 'fire', 'light'])).map((e) => [e.label, e.request.actionId])).toEqual([['Sit by the fire', 'campfire']]);
    expect(on(kind('well', ['building', 'water_point'])).map((e) => [e.label, e.request.actionId])).toEqual([['Draw water', 'draw_water']]);
    expect(on(kind('quarry', ['quarryable', 'quarry', 'built'])).map((e) => [e.label, e.request.actionId])).toEqual([['Mine here', 'gather_stone']]);
    expect(on(kind('rock', ['rock', 'quarryable'])).map((e) => e.label)).toEqual(['Gather stone here']);
  });

  it('offers tending on an animal, aimed at its tile', () => {
    expect(animalWorldActions({ x: 5, y: 6 })).toEqual([{ label: 'Tend', request: { actionId: 'tend_animals', target: { type: 'tile', x: 5, y: 6 } } }]);
  });

  it('offers the pastimes only where the simulation said they can happen, and never more than eight entries', () => {
    const labels = (available: string[], fixed: number): string[] => villagerMenuEntries('mia', available, fixed).map((e) => e.label);
    expect(labels([], 2)).not.toContain('Sit on a bench');
    expect(labels(['sit_bench'], 2)).toContain('Sit on a bench');
    expect(labels(['read', 'sit_bench', 'watch_water', 'campfire'], 2).slice(0, 4)).toEqual(LEISURE_ACTIONS.map(([label]) => label));
    for (const fixed of [2, 3, 4]) {
      expect(fixed + villagerMenuEntries('mia', ['read', 'sit_bench', 'watch_water', 'campfire'], fixed).length).toBeLessThanOrEqual(MENU_LIMIT);
    }
    expect(MENU_LIMIT).toBe(8);
  });
});
