import { describe, expect, it } from 'vitest';
import { sketchWorld } from '../testing/sketch-world.js';
import { TileGrid } from '../world/tile-grid.js';
import { World } from '../world.js';
import { MAP_HEADING, renderMapGrid } from './map-grid.js';

describe('renderMapGrid', () => {
  it.each([64, 72, 100, 123])('aligns coordinate digits with every tile on a %i-wide map', (width) => {
    const grid = new TileGrid(width, 12, 'grass');
    grid.setGround(width - 2, 10, 'road');
    const [heading, ...lines] = renderMapGrid(grid).split('\n');
    const headerHeight = width >= 100 ? 3 : 2;
    expect(heading).toBe(MAP_HEADING);
    const header = lines.slice(0, headerHeight);
    const rows = lines.slice(headerHeight, headerHeight + grid.height);
    for (const line of [...header, ...rows]) expect(line).toHaveLength(width + 3);
    for (let x = 0; x < width; x++) {
      expect(header.map((line) => line[x + 3]).join('')).toBe(String(x).padStart(headerHeight, '0'));
    }
    for (const [y, row] of rows.entries()) expect(row.slice(0, 3)).toBe(`${String(y).padStart(2)} `);
    expect(rows[10]?.[width + 1]).toBe('#');
  });

  it('shows features and construction over water and ground, with a legend of only the glyphs used', () => {
    const grid = new TileGrid(8, 4, 'meadow');
    grid.setGround(0, 0, 'road');
    grid.setGround(2, 0, 'sand');
    grid.setGround(3, 0, 'tilled_soil');
    grid.setGround(0, 2, 'stone');
    const water = new Uint8Array(grid.size);
    water[grid.index(0, 0)] = 1;
    water[grid.index(1, 0)] = 3;
    water[grid.index(2, 1)] = 2;
    water[grid.index(6, 1)] = 1;
    grid.setWaterDepths(water);
    const properties = { placedBy: 'world', usesLeft: 0, changeAtMs: null } as const;
    grid.addFeature({ ...properties, id: 'rock', kind: 'rock', x: 4, y: 0, w: 1, h: 1 });
    grid.addFeature({ ...properties, id: 'house', kind: 'house', x: 2, y: 1, w: 3, h: 2 });
    grid.addFeature({ ...properties, id: 'site', kind: 'construction_site', x: 6, y: 1, w: 1, h: 1 });
    grid.addFeature({ ...properties, id: 'custom', kind: 'constructor', x: 5, y: 2, w: 1, h: 1 });
    const lines = renderMapGrid(grid).split('\n');
    expect(lines.slice(3, 7)).toEqual(['0 ~=:"o...', '1 ..jjj.&.', '2 ^.jjj?..', '3 ........']);
    expect(lines.slice(7)).toEqual([
      'Legend: o rock  j house  & construction_site',
      '. grass/meadow  : sand  ^ stone  " tilled_soil  ~ shallow_water  = deep_water  ? custom/unknown',
    ]);
  });

  it('leaves villagers and animals off the grid', () => {
    const world = sketchWorld({ rows: ['....', '....', '....'], villagers: { mia: [1, 1] } });
    expect(world.place({ placeable: 'sheep', at: { x: 2, y: 1 }, source: 'user' }).accepted).toBe(true);
    expect(renderMapGrid(world.map).split('\n')[4]).toBe('1 ....');
  });

  it('renders the same default world twice and stays under 3,916 characters', () => {
    const world = World.generate({ seed: 3 });
    const grid = renderMapGrid(world.map);
    expect(grid).toBe(renderMapGrid(world.map));
    expect(grid.length).toBeLessThan(3916);
  });
});
