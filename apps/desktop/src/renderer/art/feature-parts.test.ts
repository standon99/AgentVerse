import type { WorldFeature } from '@agent-village/protocol';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { constructionStage, featureParts, footprintOrigin, type Surroundings } from './feature-parts.js';
import { readManifest, spriteDefinition } from './manifest.js';

const manifest = readManifest(JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../../../assets/manifest.json'), 'utf8')));
const theme = manifest.themes['medieval']!;

/** Surroundings from a list of features and water tiles. */
function around(features: readonly WorldFeature[], water: readonly string[] = []): Surroundings {
  const at = (x: number, y: number): WorldFeature | undefined => features.find((f) => x >= f.x && x < f.x + (f.w ?? 1) && y >= f.y && y < f.y + (f.h ?? 1));
  return { kindAt: (x, y) => at(x, y)?.kind ?? null, idAt: (x, y) => at(x, y)?.id ?? null, damGroupAt: (x, y) => at(x, y)?.damGroup, waterAt: (x, y) => (water.includes(`${x},${y}`) ? 1 : 0) };
}
const one = (id: string, kind: string, x: number, y: number, extra: Partial<WorldFeature> = {}): WorldFeature => ({ id, kind, x, y, ...extra });

describe('featureParts', () => {
  it('re-chooses a wall when a neighbour appears: a post becomes the end of a run', () => {
    const wall = one('a', 'wall', 3, 3);
    expect(featureParts(manifest, theme, wall, around([wall]))[0]?.id).toBe('wall.0');
    const next = one('b', 'wall', 4, 3);
    expect(featureParts(manifest, theme, wall, around([wall, next]))[0]?.id).toBe('wall.2');
    expect(featureParts(manifest, theme, next, around([wall, next]))[0]?.id).toBe('wall.8');
  });

  it('turns a gate between fences east-west and links a wall to it', () => {
    const fences = [one('a', 'fence', 2, 2), one('g', 'gate', 3, 2), one('b', 'fence', 4, 2)];
    expect(featureParts(manifest, theme, fences[1]!, around(fences))[0]?.id).toBe('gate.ew_fence');
    expect(featureParts(manifest, theme, fences[0]!, around(fences))[0]?.id).toBe('fence.2');
  });

  it('draws a bridge over a stream as deck pieces with the near rail in front, and a landing on each bank', () => {
    const bridge = one('b', 'bridge', 5, 5);
    const water = ['5,3', '5,4', '5,5', '5,6', '5,7'];
    const parts = featureParts(manifest, theme, bridge, around([bridge], water));
    expect(parts.map((p) => `${p.id}@${p.tileX},${p.tileY}:${p.layer}`)).toEqual([
      'bridge.ew_mid.back@5,5:deck',
      'bridge.ew_mid.front@5,5:sorted',
      'bridge.ew_end_w.back@4,5:deck',
      'bridge.ew_end_w.front@4,5:sorted',
      'bridge.ew_end_e.back@6,5:deck',
      'bridge.ew_end_e.front@6,5:sorted',
    ]);
    const lake = featureParts(manifest, theme, bridge, around([bridge], ['4,5', '6,5']));
    expect(lake.every((p) => p.id.startsWith('bridge.ns_'))).toBe(true);
  });

  it('tiles a 4 by 3 construction site to its footprint and picks the stage from progress', () => {
    const site = (progress: number): WorldFeature => one('s', 'construction_site', 2, 2, { w: 4, h: 3, site: { feature: 'town_hall', progress } });
    for (const [progress, stage] of [[0, 'staked'], [0.4, 'frame'], [0.9, 'nearly_done']] as const) {
      const parts = featureParts(manifest, theme, site(progress), around([site(progress)]));
      const pieces = parts.filter((p) => p.id.startsWith('construction.') && p.id !== 'construction.pile');
      expect(pieces).toHaveLength(12);
      expect(new Set(pieces.map((p) => `${p.tileX},${p.tileY}`)).size).toBe(12);
      expect(pieces.every((p) => p.id.startsWith(`construction.${stage}.`))).toBe(true);
      expect(parts.filter((p) => p.id === 'construction.pile')).toHaveLength(1);
    }
    // A stretch of road is staked tile by tile with no pile.
    const road = one('r', 'construction_site', 1, 1, { site: { feature: null, progress: 0 } });
    expect(featureParts(manifest, theme, road, around([road])).map((p) => p.id)).toEqual(['construction.staked.0']);
    expect(constructionStage(['a', 'b', 'c'], 1)).toBe('c');
  });

  it('places buildings by their footprint origin and anchor, and puts crops under the villagers', () => {
    const hut = one('h', 'hut', 4, 4, { w: 2, h: 2 });
    const [part] = featureParts(manifest, theme, hut, around([hut]));
    expect([part?.id, part?.tileX, part?.tileY]).toEqual(['hut', 4, 5]);
    const hall = one('t', 'town_hall', 10, 2, { w: 4, h: 3 });
    expect(featureParts(manifest, theme, hall, around([hall]))[0]).toMatchObject({ id: 'town_hall', tileX: 10, tileY: 4 });
    const stall = one('m', 'market_stall', 1, 1, { w: 2 });
    expect(featureParts(manifest, theme, stall, around([stall]))[0]).toMatchObject({ id: 'market_stall', tileX: 1, tileY: 1 });
    const crop = featureParts(manifest, theme, one('c', 'crop_ripe', 2, 2), around([]))[0];
    expect(crop).toMatchObject({ id: 'crop.ripe', groundLevel: true });
    const old = spriteDefinition(manifest, 'house.brick_small')!;
    // The older houses list their footprint above an entrance tile in front of the door.
    expect(footprintOrigin(old, one('x', 'house.brick_small', 5, 5, { w: 4, h: 4 }))).toEqual([7, 9]);
  });

  it('draws a tree of the same species at every growth stage', () => {
    const species = ['sapling', 'young_tree', 'tree'].map((kind) => featureParts(manifest, theme, one('t', kind, 9, 4), around([]))[0]?.id);
    const family = theme.growthFamilies?.find((f) => f.sapling === species[0]);
    expect(species).toEqual([family?.sapling, family?.young, family?.mature]);
  });
});

it('links only axial neighbours of the same dam and defaults to a lone weir', () => {
  const axis = 'column';
  const dam = (id: string, y: number, damGroup = 'dam1', spillway = false) => one(id, 'dam', 5, y, { dam: { axis, spillway }, damGroup });
  const start = dam('start', 4);
  const opening = dam('opening', 5, 'dam1', true);
  const other = dam('other', 6, 'dam2');
  const context = around([start, opening, other]);
  expect(featureParts(manifest, theme, start, context)[0]?.id).toBe('dam.column.start');
  expect(featureParts(manifest, theme, opening, context)[0]).toMatchObject({ id: 'dam.column.spillway', definition: { frames: 4, frameMs: 160, sortY: 15, anchor: [16, 32] } });
  expect(featureParts(manifest, theme, other, context)[0]?.id).toBe('dam.column.lone');
  expect(featureParts(manifest, theme, one('old', 'dam', 5, 7), context)[0]?.id).toBe('dam.row.lone');
});
