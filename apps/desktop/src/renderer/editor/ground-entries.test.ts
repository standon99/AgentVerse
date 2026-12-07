import type { GroundInfo } from '@agent-village/protocol';
import { describe, expect, it } from 'vitest';
import { groundEntries, isGroundEntry } from './ground-entries.js';

const ground = (id: string, extra: Partial<GroundInfo> = {}): GroundInfo => ({ id, label: id.replace('_', ' '), farmland: false, unpaintable: false, ...extra });

const STOCK: readonly GroundInfo[] = [
  ground('grass'),
  ground('meadow'),
  ground('dirt'),
  ground('sand'),
  ground('stone'),
  ground('road', { unpaintable: true }),
  ground('tilled_soil', { farmland: true, unpaintable: true }),
];

describe('ground palette entries', () => {
  it('offers grass, meadow, dirt, sand and stone, in order, and nothing else', () => {
    expect(groundEntries(STOCK).map((entry) => entry.ground)).toEqual(['grass', 'meadow', 'dirt', 'sand', 'stone']);
  });

  it('leaves out roads, tilled soil and water even if the list does not mark them', () => {
    const unmarked = [ground('road'), ground('tilled_soil'), ground('water'), ground('dirt')];
    expect(groundEntries(unmarked).map((entry) => entry.ground)).toEqual(['dirt']);
  });

  it('leaves out farmland and any ground a theme marks unpaintable', () => {
    const grounds = [ground('mud', { unpaintable: true }), ground('furrow', { farmland: true }), ground('moss')];
    expect(groundEntries(grounds).map((entry) => entry.ground)).toEqual(['moss']);
  });

  it('makes entries that paint at once: one tile, free, in the Ground category, with a capitalised name', () => {
    const [grass] = groundEntries(STOCK);
    expect(grass).toMatchObject({ id: 'ground:grass', title: 'Grass', category: 'ground', feature: null, animal: null, footprint: { w: 1, h: 1 }, modes: ['single'], cost: {}, instantOnly: true, custom: false });
  });

  it('offers nothing when there are no grounds', () => {
    expect(groundEntries([])).toEqual([]);
  });

  it('tells a ground entry from a thing to place', () => {
    const [grass] = groundEntries(STOCK);
    expect(isGroundEntry(grass)).toBe(true);
    expect(isGroundEntry(grass ? { ...grass, category: 'nature', ground: null } : undefined)).toBe(false);
    expect(isGroundEntry(undefined)).toBe(false);
  });
});
