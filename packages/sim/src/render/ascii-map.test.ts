import { describe, expect, it } from 'vitest';
import { sketchWorld } from '../testing/sketch-world.js';
import { DEFAULT_FEATURE_KINDS } from '../world/kinds.js';
import { STOCK_SPECIES } from '../animals/species.js';
import { AsciiMap, DEFAULT_GLYPHS } from './ascii-map.js';

describe('the text map', () => {
  it('has a glyph for every stock feature kind (the town hall no longer shows as ?)', () => {
    for (const kind of DEFAULT_FEATURE_KINDS) expect(DEFAULT_GLYPHS.features[kind.id], kind.id).toBeDefined();
    expect(DEFAULT_GLYPHS.features['town_hall']).not.toBe('?');
  });

  it('gives every new kind and every species a glyph of its own, none clashing with another', () => {
    const fresh = ['town_hall', 'shop', 'tavern', 'townhouse', 'workshop', 'watchtower', 'stone_keep', 'quarry', 'fountain', 'statue', 'bench', 'signpost', 'hay_bale', 'barrel', 'crate', 'sacks', 'woodpile', 'flower_planter', 'scarecrow', 'cart', 'wagon', 'rowboat'];
    const animals = STOCK_SPECIES.map((s) => DEFAULT_GLYPHS.animals[s.id]);
    expect(animals.every((g) => g !== undefined && g.length === 1)).toBe(true);
    const others = [
      ...Object.entries(DEFAULT_GLYPHS.features).filter(([k]) => !fresh.includes(k) && k !== 'bare_bush').map(([, g]) => g),
      ...Object.values(DEFAULT_GLYPHS.ground),
      DEFAULT_GLYPHS.villager,
      DEFAULT_GLYPHS.shallowWater,
      DEFAULT_GLYPHS.deepWater,
      DEFAULT_GLYPHS.unknown,
    ];
    const mine = [...fresh.map((k) => DEFAULT_GLYPHS.features[k]), ...animals];
    expect(new Set(mine).size).toBe(mine.length);
    for (const g of mine) expect(others, g).not.toContain(g);
  });

  it('draws every building as its glyph over its whole footprint, and the legend names them all', () => {
    const world = sketchWorld({ rows: Array.from({ length: 6 }, () => '.'.repeat(12)), villagers: { mia: [0, 0] } });
    world.applyUserEdit({ type: 'placeFeature', x: 2, y: 2, kind: 'town_hall' });
    const rows = new AsciiMap().render(world.map);
    expect(rows[2]?.slice(2, 6)).toBe('CCCC');
    expect(rows[4]?.slice(2, 6)).toBe('CCCC');
    const legend = new AsciiMap().legend();
    for (const id of ['town hall', 'shop', 'tavern', 'townhouse', 'workshop', 'watchtower', 'stone keep', 'quarry', 'fountain', 'statue', 'bench', 'signpost', 'hay bale', 'cart', 'wagon', 'rowboat']) expect(legend).toContain(id);
    for (const s of STOCK_SPECIES) expect(legend).toContain(`${DEFAULT_GLYPHS.animals[s.id]} ${s.id}`);
  });

  it('draws animals over the ground, under villagers', () => {
    const world = sketchWorld({ rows: Array.from({ length: 4 }, () => '.'.repeat(8)), villagers: { mia: [1, 1] } });
    world.place({ placeable: 'sheep', at: { x: 3, y: 1 }, source: 'user' });
    world.place({ placeable: 'duck', at: { x: 1, y: 1 }, source: 'user' });
    const rows = new AsciiMap().render(world.map, { villagers: world.villagers(), animals: world.animals() });
    expect(rows[1]).toBe(`.@.${DEFAULT_GLYPHS.animals['sheep']}....`);
  });
});
