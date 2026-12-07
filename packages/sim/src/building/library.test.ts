import { describe, expect, it } from 'vitest';
import { World } from '../world.js';
import { sketchWorld } from '../testing/sketch-world.js';
import { clearVillage } from '../demo/clear-village.js';
import { buildStarterVillage } from '../demo/starter-village.js';
import { STOCK_PLACEABLES } from './placeables.js';

describe('the library', () => {
  it('is a civic building in the catalogue, 3 by 2, built like the town hall and the shop', () => {
    const library = STOCK_PLACEABLES.find((p) => p.id === 'library');
    const hall = STOCK_PLACEABLES.find((p) => p.id === 'town_hall');
    expect(library).toMatchObject({
      title: 'Library',
      description: 'Where the village keeps what its villagers have learned. Villagers who share library facts read and write them here.',
      category: hall?.category,
      becomes: { feature: 'library' },
      footprint: { w: 3, h: 2 },
      shapes: ['free_ground'],
      forms: ['near', 'at'],
      instant: false,
      custom: false,
    });
    expect(Object.keys(library?.cost ?? {}).sort()).toEqual(['stone', 'wood']);
    expect(library?.workMs).toBeGreaterThan(0);
    const say = library?.siting.map((requirement) => requirement.say) ?? [];
    expect(say).toContain('is better near a road');
    expect(say).toContain('belongs near the square or the town hall');
    expect(say).toContain('needs clear ground in front of its door');
  });

  it('is a sheltering civic building that villagers can place and finish', () => {
    const world = sketchWorld({ rows: Array.from({ length: 8 }, () => '.'.repeat(12)), villagers: { mia: [0, 0] } });
    expect(world.kinds.features.get('library')).toMatchObject({ footprint: { w: 3, h: 2 }, blocksMovement: true, tags: expect.arrayContaining(['building', 'shelter', 'civic']) });
    world.setMode('creative');
    expect(world.place({ placeable: 'library', at: { x: 4, y: 3 }, source: 'user' })).toMatchObject({ accepted: true });
    expect(world.features().find((f) => f.kind === 'library')).toMatchObject({ x: 4, y: 3, w: 3, h: 2 });
  });

  it('stands once in the demonstration village, on its own plot near the square', () => {
    const report = buildStarterVillage(clearVillage(World.generate({ seed: 3, villagerCount: 8 })));
    const libraries = report.world.features().filter((f) => f.kind === 'library');
    expect(libraries).toHaveLength(1);
    const square = report.square!;
    const library = libraries[0]!;
    expect(Math.abs(library.x - square.x) + Math.abs(library.y - square.y)).toBeLessThanOrEqual(30);
  });
});
