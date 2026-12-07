import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { World } from '@agent-village/sim';
import { toFeature } from '../../core/world/world-translation.js';
import { C_NE, C_SW, cellHash, cornerMask, dualOps, maskOf } from './autotile.js';
import { featureArt, treeShadowId } from './feature-art.js';
import { colorMapFor, drawCalls, stripLayout, withTool } from './look-layout.js';
import { readManifest, type AssetManifest } from './manifest.js';
import { shelfPack } from './shelf-pack.js';
import { dirtyRegions, TerrainPainter, type CellRect, type TerrainGrid } from './terrain-painter.js';

const repo = resolve(import.meta.dirname, '../../../../..');
const raw: unknown = JSON.parse(readFileSync(resolve(repo, 'assets/manifest.json'), 'utf8'));
const manifest: AssetManifest = readManifest(raw);

/** The pipeline's reference implementation, plain JavaScript; loaded by path so it needs no types. */
async function reference<T>(file: string): Promise<T> {
  return (await import(/* @vite-ignore */ pathToFileURL(resolve(repo, 'tools/asset-pipeline/runtime', file)).href)) as T;
}

/**
 * A small map with every awkward shape: one-cell streams straight and diagonal, a lone pond, a
 * pond with a deep middle, lone cells and one-wide strips of sand, dirt, stone and meadow inside
 * each other, and a stream running from grass into sand.
 */
function sampleGrid(): TerrainGrid {
  const width = 20;
  const height = 14;
  const ground: string[][] = Array.from({ length: height }, () => Array.from({ length: width }, () => 'grass'));
  const depth: number[][] = Array.from({ length: height }, () => Array.from({ length: width }, () => 0));
  for (let y = 0; y < height; y++) depth[y]![1] = 1;
  for (let x = 3; x < 10; x++) depth[2]![x] = 1;
  for (let i = 0; i < 5; i++) depth[4 + i]![3 + i] = 1;
  depth[1]![15] = 1;
  for (let y = 4; y <= 6; y++) for (let x = 14; x <= 16; x++) depth[y]![x] = 1;
  depth[5]![15] = 2;
  for (let y = 9; y < 14; y++) for (let x = 12; x < 20; x++) ground[y]![x] = 'sand';
  for (let x = 8; x < 20; x++) depth[12]![x] = 1;
  ground[10]![14] = 'grass';
  ground[10]![16] = 'dirt';
  for (let x = 3; x < 9; x++) ground[10]![x] = 'dirt';
  ground[9]![4] = 'sand';
  ground[11]![5] = 'stone';
  for (let x = 3; x < 9; x++) ground[12]![x] = x % 2 === 0 ? 'meadow' : 'stone';
  for (let x = 17; x < 20; x++) ground[3]![x] = 'stone';
  depth[2]![18] = 1;
  // Roads: a one-cell road crossing the one-cell stream (x = 1) where a bridge would stand, a bend,
  // a junction, a road ending at the shore of the pond, and a lone road cell.
  for (let x = 0; x < 12; x++) ground[13]![x] = 'road';
  for (let y = 9; y < 14; y++) ground[y]![2] = 'road';
  ground[0]![10] = 'road';
  ground[5]![19] = 'road';
  for (let x = 11; x <= 13; x++) ground[3]![x] = 'road';
  ground[4]![13] = 'road';
  // A farm plot with a notch, and a lone tilled cell beside sand.
  for (let y = 0; y < 3; y++) for (let x = 11; x < 15; x++) ground[y]![x] = 'tilled_soil';
  ground[1]![12] = 'grass';
  ground[8]![17] = 'tilled_soil';
  return { width, height, ground: (x, y) => ground[y]?.[x] ?? 'grass', depth: (x, y) => depth[y]?.[x] ?? 0 };
}

type ReferenceOp = Record<string, unknown>;

function asReference(ops: readonly ReturnType<TerrainPainter['ops']>[number][]): ReferenceOp[] {
  return ops.map((op) =>
    op.kind === 'sheet' ? { file: op.file, sx: op.sx, sy: op.sy, w: op.w, h: op.h, x: op.x, y: op.y } : { file: op.file, decal: true, x: op.x, y: op.y },
  );
}

describe('manifest', () => {
  it('reads the shipped manifest and rejects other JSON', () => {
    expect(manifest.tileSize).toBe(32);
    expect(() => readManifest({ schema: 'other' })).toThrow(/schema/);
  });
});

describe('TerrainPainter', () => {
  type Reference = { terrainOps: (m: unknown, g: TerrainGrid, theme?: string, rect?: CellRect) => ReferenceOp[] };

  it('produces exactly the reference operations for a whole map of awkward shapes', async () => {
    const { terrainOps } = await reference<Reference>('terrain.mjs');
    const grid = sampleGrid();
    const ours = new TerrainPainter(manifest, 'medieval').ops(grid, { x0: 0, y0: 0, x1: grid.width, y1: grid.height });
    expect(asReference(ours)).toEqual(terrainOps(raw, grid));
  });

  it('matches the reference for part of a map too, which is how changes are repainted', async () => {
    const { terrainOps } = await reference<Reference>('terrain.mjs');
    const grid = sampleGrid();
    const rect = { x0: 2, y0: 3, x1: 9, y1: 13 };
    expect(asReference(new TerrainPainter(manifest, 'medieval').ops(grid, rect))).toEqual(terrainOps(raw, grid, 'medieval', rect));
  });

  it('matches the reference for ordered detail, including an oversized piece', async () => {
    const { terrainOps } = await reference<Reference>('terrain.mjs');
    const grass = manifest.terrain.grounds['grass']!;
    const detail = [
      { id: 'wide', perTile: 1, pieces: [{ file: 'wide.png', size: [40, 32] }] },
      { id: 'small', perTile: 1, pieces: [{ file: 'small.png', size: [8, 10] }] },
    ] as const;
    const withDetail = { ...manifest, terrain: { ...manifest.terrain, grounds: { ...manifest.terrain.grounds, grass: { ...grass, detail } } } };
    const grid = { width: 2, height: 1, ground: () => 'grass', depth: () => 0 };
    const ops = new TerrainPainter(withDetail, 'medieval').ops(grid, { x0: 0, y0: 0, x1: 2, y1: 1 });
    expect(asReference(ops)).toEqual(terrainOps(withDetail, grid));
    const decals = ops.filter((op) => op.kind === 'decal');
    expect(decals.map((op) => op.file)).toEqual(['wide.png', 'wide.png', 'small.png', 'small.png']);
    expect(decals.slice(0, 2).map(({ x, y }) => [x, y])).toEqual([[-4, 0], [28, 0]]);
    decals.slice(2).forEach(({ x, y }, index) => {
      expect(x - index * 32).toBeGreaterThanOrEqual(0);
      expect(x - index * 32).toBeLessThanOrEqual(24);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(22);
    });
  });

  it('splits a one-cell stream between two corner tiles, so the water straddles the cell centre', () => {
    const grid = sampleGrid();
    const ops = new TerrainPainter(manifest, 'medieval').ops(grid, { x0: 0, y0: 0, x1: grid.width, y1: grid.height });
    const bank = manifest.terrain.sets['water_grass_bank'];
    if (!bank) throw new Error('missing');
    const piece = (i: number, j: number): { sx: number } | undefined =>
      ops.find((op): op is Extract<typeof op, { kind: 'sheet' }> => op.kind === 'sheet' && op.x === i * 32 - 16 && op.y === j * 32 - 16 && op.sy === (bank.blob[1] + 1) * 32 && op.sx >= bank.blob[0] * 32 && op.sx < (bank.blob[0] + 3) * 32);
    // The stream runs down x = 1. Corner tile i = 1 has it on its right (the left-edge piece),
    // i = 2 on its left (the right-edge piece): water on both sides of the cell's centre line.
    expect(piece(1, 7)?.sx).toBe((bank.blob[0] + 0) * 32);
    expect(piece(2, 7)?.sx).toBe((bank.blob[0] + 2) * 32);
  });

  it('marks only the chunks around changed tiles for repainting', () => {
    const regions = dirtyRegions([{ x: 15, y: 3 }], 64, 40, 16);
    expect(regions).toEqual([
      { x0: 13, y0: 1, x1: 16, y1: 6 },
      { x0: 16, y0: 1, x1: 18, y1: 6 },
    ]);
  });
});

describe('corner tiling', () => {
  it('matches the reference for every corner mask and both saddle styles', async () => {
    const ref = await reference<{ dualOps: typeof dualOps; cornerMask: typeof cornerMask }>('autotile.mjs');
    const set = manifest.terrain.sets['water_grass_bank'];
    if (!set) throw new Error('missing');
    for (let mask = 0; mask < 16; mask++) {
      expect(dualOps(set, mask, 3, 5, 32, 2)).toEqual(ref.dualOps(set, mask, 3, 5, 32, 2));
      expect(dualOps(set, mask, 3, 5, 32, 2, 'separate')).toEqual(ref.dualOps(set, mask, 3, 5, 32, 2, 'separate'));
    }
    const inRegion = (x: number, y: number): boolean => (x * 5 + y * 3) % 4 === 0;
    expect(cornerMask(inRegion, 4, 4)).toBe(ref.cornerMask(inRegion, 4, 4));
    expect(dualOps(set, C_NE | C_SW, 0, 0, 32, 0)).toHaveLength(4);
  });
});

describe('autotile helpers', () => {
  it('match the reference', async () => {
    const ref = await reference<{ maskOf: typeof maskOf; cellHash: typeof cellHash }>('autotile.mjs');
    const inRegion = (x: number, y: number): boolean => (x * 7 + y * 3) % 4 !== 0;
    for (let i = 0; i < 50; i++) {
      expect(maskOf(inRegion, i, i * 2)).toBe(ref.maskOf(inRegion, i, i * 2));
      expect(cellHash(i, 3 * i, 5)).toBe(ref.cellHash(i, 3 * i, 5));
    }
  });
});

describe('villager composition', () => {
  it('draws the same layers in the same order as the reference, tool animations included', async () => {
    const ref = await reference<{ drawCalls: (...args: unknown[]) => { size: number; calls: { file: string; sx: number; sy: number; dx: number; dy: number }[] } }>('compose.mjs');
    for (const preset of ['knight', 'farmer', 'chef']) {
      const look = manifest.presets[preset]?.look;
      if (!look) throw new Error(preset);
      for (const [animation, tool] of [['walk', null], ['tool_axe', 'tool.axe'], ['tool_rod', 'tool.fishing_rod'], ['watering', 'tool.watering_can']] as const) {
        const withIt = withTool(look, tool);
        const ours = drawCalls(manifest, withIt, animation, 'e', 2);
        const theirs = ref.drawCalls(raw, withIt, animation, 'e', 2);
        expect(ours.size).toBe(theirs.size);
        expect(ours.calls.map((c) => [c.file, c.sx, c.sy, c.dx, c.dy])).toEqual(theirs.calls.map((c) => [c.file, c.sx, c.sy, c.dx, c.dy]));
      }
    }
  });

  it('recolours skin from the look and leaves base colours alone', () => {
    const look = manifest.presets['villager']?.look;
    const body = manifest.parts['body.human'];
    if (!look || !body) throw new Error('missing');
    expect(colorMapFor(manifest, body, { part: 'body.human' }, look).length).toBe(6);
    expect(colorMapFor(manifest, body, { part: 'body.human' }, { ...look, skin: 'light' })).toEqual([]);
  });

  it('lays out each distinct picture once', () => {
    const axe = manifest.characters.animations['tool_axe'];
    if (!axe) throw new Error('missing');
    const layout = stripLayout(axe);
    expect(layout.cells).toHaveLength(5);
    expect(layout.frameToCell).toEqual([0, 0, 1, 1, 2, 3, 4, 4, 4, 4]);
  });
});

describe('feature art', () => {
  it('uses the same family as a tree grows and selects other natural pictures by variant', () => {
    const theme = manifest.themes['medieval']!;
    const stages = { sapling: 'sapling', young_tree: 'young', tree: 'mature' } as const;
    const families = theme.growthFamilies!;
    for (const [kind, stage] of Object.entries(stages)) {
      for (const [index, family] of families.entries()) {
        expect(featureArt(manifest, theme, kind, 1, 2, index)).toMatchObject({ id: family[stage] });
        expect(featureArt(manifest, theme, kind, 9, 14, index)).toMatchObject({ id: family[stage] });
      }
    }
    for (const kind of ['rock', 'flowers', 'bush']) {
      const pictures = theme.features[kind]!;
      expect(pictures.length).toBeGreaterThan(0);
      for (const [index, id] of pictures.entries()) {
        expect(featureArt(manifest, theme, kind, 1, 2, index)).toMatchObject({ id });
        expect(featureArt(manifest, theme, kind, 9, 14, index)).toMatchObject({ id });
      }
    }
  });

  it('draws an older save with the original tile hash', () => {
    const theme = manifest.themes['medieval']!;
    const snapshot = World.generate({ seed: 'legacy-art', villagerCount: 0 }).snapshot();
    const legacy = { ...snapshot, features: snapshot.features.map(({ variant: _variant, ...feature }) => feature) };
    const world = World.restore(JSON.parse(JSON.stringify(legacy)));
    for (const kind of ['tree', 'rock', 'flowers', 'bush']) {
      const feature = toFeature(world.features().find((item) => item.kind === kind)!);
      expect(feature).not.toHaveProperty('variant');
      const pictures = kind === 'tree' ? theme.growthFamilies!.map((family) => family.mature) : theme.features[kind]!;
      const index = Math.floor(cellHash(feature.x, feature.y, 11) * pictures.length);
      expect(featureArt(manifest, theme, kind, feature.x, feature.y, feature.variant)).toMatchObject({ id: pictures[index] });
    }
  });

  it('uses every new mature tree across the village', () => {
    const theme = manifest.themes['medieval']!;
    const expected = Object.entries(manifest.features)
      .filter(([, definition]) => definition.kind === 'tree' && definition.file?.startsWith('world/nature/'))
      .map(([id]) => id);
    expect(expected).toHaveLength(10);
    const chosen = new Set<string>();
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const art = featureArt(manifest, theme, 'tree', x, y);
      if (art.type !== 'sprite') throw new Error(`No tree sprite at ${x}, ${y}`);
      expect(manifest.features[art.id]).toBe(art.definition);
      chosen.add(art.id);
    }
    expect(chosen).toEqual(new Set(expected));
  });

  it('prefers a tree’s own shadow and falls back to the theme shadow', () => {
    const theme = manifest.themes['medieval']!;
    expect(treeShadowId({ kind: 'tree', shadow: 'shadow.tree_large' }, theme)).toBe('shadow.tree_large');
    expect(treeShadowId({ kind: 'young_tree' }, theme)).toBe('shadow.tree');
    expect(treeShadowId({ kind: 'bush' }, theme)).toBeUndefined();
  });

  it('picks a stable sprite variant per tile and the ripple effect for springs', () => {
    const theme = manifest.themes['medieval'];
    if (!theme) throw new Error('missing');
    const a = featureArt(manifest, theme, 'tree', 4, 7);
    expect(a).toEqual(featureArt(manifest, theme, 'tree', 4, 7));
    expect(a.type).toBe('sprite');
    expect(featureArt(manifest, theme, 'spring', 1, 1)).toEqual({ type: 'effect', effect: 'water_ripple' });
    expect(featureArt(manifest, theme, 'castle', 1, 1)).toEqual({ type: 'none' });
  });
});

describe('shelfPack', () => {
  it('places items without overlap inside the width', () => {
    const items = [
      { width: 90, height: 120 },
      { width: 30, height: 20 },
      { width: 60, height: 60 },
      { width: 64, height: 31 },
    ];
    const { placements, height } = shelfPack(items, 128);
    const boxes = items.map((item, i) => ({ ...item, ...(placements[i] as { x: number; y: number }) }));
    for (const box of boxes) {
      expect(box.x + box.width).toBeLessThanOrEqual(128);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        expect(overlap).toBe(false);
      }
    }
  });
});

describe('town art', () => {
  it('draws roads and tilled soil from their own sheets, in layer order after the grass', () => {
    const grid = sampleGrid();
    const ops = new TerrainPainter(manifest, 'medieval').ops(grid, { x0: 0, y0: 0, x1: grid.width, y1: grid.height });
    const files = ops.filter((op) => op.kind === 'sheet').map((op) => (op as { file: string }).file);
    expect(files).toContain('world/terrain/road.png');
    expect(files).toContain('world/terrain/tilled_soil.png');
    expect(files.lastIndexOf(manifest.terrain.sheet)).toBeLessThan(files.indexOf('world/terrain/road.png'));
    expect(files.lastIndexOf('world/terrain/road.png')).toBeLessThan(files.indexOf('world/terrain/tilled_soil.png'));
  });

  it('keeps a tree species through its growth stages, for every tile', () => {
    const theme = manifest.themes['medieval'];
    if (!theme) throw new Error('missing');
    for (let i = 0; i < 40; i++) {
      const [x, y] = [i * 3 + 1, i * 7 + 2];
      const ids = ['sapling', 'young_tree', 'tree'].map((kind) => {
        const art = featureArt(manifest, theme, kind, x, y);
        return art.type === 'sprite' ? art.id : '';
      });
      const family = theme.growthFamilies?.find((f) => f.sapling === ids[0] && f.young === ids[1] && f.mature === ids[2]);
      expect(family).toBeDefined();
    }
  });

  it('finds buildings and props as well as features', () => {
    const theme = manifest.themes['medieval'];
    if (!theme) throw new Error('missing');
    for (const kind of ['hut', 'storehouse', 'well', 'market_stall', 'lamp_post', 'town_hall', 'crop_ripe']) {
      expect(featureArt(manifest, theme, kind, 3, 3).type).toBe('sprite');
    }
  });
});
