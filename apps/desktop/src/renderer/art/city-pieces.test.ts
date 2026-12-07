import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { STOCK_PLACEABLES } from '@agent-village/sim';
import { describe, expect, it } from 'vitest';
import { featureParts, type Surroundings } from './feature-parts.js';
import { readManifest, spriteDefinition } from './manifest.js';

const repo = resolve(import.meta.dirname, '../../../../..');
const manifest = readManifest(JSON.parse(readFileSync(resolve(repo, 'assets/manifest.json'), 'utf8')));
const theme = manifest.themes['medieval']!;

const NEW_KINDS = ['shop', 'tavern', 'townhouse', 'workshop', 'watchtower', 'stone_keep', 'quarry', 'fountain', 'statue', 'bench', 'signpost', 'hay_bale', 'barrel', 'crate', 'sacks', 'woodpile', 'flower_planter', 'scarecrow', 'cart', 'wagon', 'rowboat'];
const ALONE: Surroundings = { kindAt: () => null, idAt: () => null, waterAt: () => 0 };
const footprintOf = (id: string): { w: number; h: number } => STOCK_PLACEABLES.find((p) => p.id === id)?.footprint ?? { w: 1, h: 1 };

describe('the new buildings and pieces', () => {
  it.each(NEW_KINDS)('%s is drawn from the manifest, on its footprint, by its anchor and sort line', (kind) => {
    const { w, h } = footprintOf(kind);
    const feature = { id: 'f', kind, x: 10, y: 20, ...(w > 1 ? { w } : {}), ...(h > 1 ? { h } : {}) };
    const parts = featureParts(manifest, theme, feature, ALONE);
    expect(parts, kind).toHaveLength(1);
    const part = parts[0]!;
    const def = spriteDefinition(manifest, kind)!;
    expect(part.definition).toBe(def);
    expect(def.anchor, kind).toBeDefined();
    expect(def.sortY, kind).toBeDefined();
    // The art's footprint is as big as the simulation's, and the sprite stands on the bottom-left tile of it.
    expect(def.footprint?.length).toBe(w * h);
    expect([part.tileX, part.tileY]).toEqual([10, 20 + h - 1]);
    expect(part.layer).toBe('sorted');
  });

  it('accounts for the four-pixel roof overhang on city gables', () => {
    expect(spriteDefinition(manifest, 'tavern')?.anchor?.[0]).toBe(20);
    expect(spriteDefinition(manifest, 'townhouse')?.anchor?.[0]).toBe(20);
    expect(spriteDefinition(manifest, 'shop')?.anchor?.[0]).toBe(20);
    expect(spriteDefinition(manifest, 'workshop')?.anchor?.[0]).toBe(20);
  });

  it('knows the fountain is a strip of frames, and the rowboat is for water', () => {
    const fountain = spriteDefinition(manifest, 'fountain')!;
    expect(fountain.frames).toBe(3);
    expect(fountain.frameSize).toEqual([64, 96]);
    expect(fountain.frameMs).toBeGreaterThan(0);
    expect(spriteDefinition(manifest, 'rowboat')?.placeOn).toBe('water');
    expect(STOCK_PLACEABLES.find((p) => p.id === 'rowboat')?.shapes).toContain('on_water');
  });

  it.each(NEW_KINDS.filter((kind) => footprintOf(kind).w * footprintOf(kind).h > 1))('a construction site for %s tiles its whole footprint', (kind) => {
    const { w, h } = footprintOf(kind);
    const site = { id: 'site1', kind: 'construction_site', x: 5, y: 5, w, h, site: { feature: kind, progress: 0.4 } };
    const around: Surroundings = { kindAt: () => null, idAt: (x, y) => (x >= 5 && x < 5 + w && y >= 5 && y < 5 + h ? 'site1' : null), waterAt: () => 0 };
    for (const progress of [0, 0.4, 0.9]) {
      const parts = featureParts(manifest, theme, { ...site, site: { ...site.site, progress } }, around);
      const tiles = new Set(parts.map((p) => `${p.tileX},${p.tileY}`));
      for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) expect(tiles.has(`${5 + dx},${5 + dy}`), `${kind} ${progress} ${dx},${dy}`).toBe(true);
    }
  });
});
