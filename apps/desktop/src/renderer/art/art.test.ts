import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cellHash, maskOf } from './autotile.js';
import { featureArt } from './feature-art.js';
import { colorMapFor, drawCalls, stripLayout, withTool } from './look-layout.js';
import { readManifest, type AssetManifest } from './manifest.js';
import { shelfPack } from './shelf-pack.js';
import { dirtyRegions, TerrainPainter, type TerrainGrid } from './terrain-painter.js';

const repo = resolve(import.meta.dirname, '../../../../..');
const raw: unknown = JSON.parse(readFileSync(resolve(repo, 'assets/manifest.json'), 'utf8'));
const manifest: AssetManifest = readManifest(raw);

/** The pipeline's reference implementation, plain JavaScript; loaded by path so it needs no types. */
async function reference<T>(file: string): Promise<T> {
  return (await import(/* @vite-ignore */ pathToFileURL(resolve(repo, 'tools/asset-pipeline/runtime', file)).href)) as T;
}

/** A small map with grass, meadow, sand, stone and a winding stream with a deep pond. */
function sampleGrid(): TerrainGrid {
  const width = 14;
  const height = 10;
  const ground = (x: number, y: number): string => (x < 3 ? 'sand' : y > 7 ? 'stone' : (x + y) % 5 === 0 ? 'meadow' : 'grass');
  const depth = (x: number, y: number): number => {
    if (x >= 6 && x <= 9 && y >= 3 && y <= 6) return x >= 7 && x <= 8 && y >= 4 && y <= 5 ? 2 : 1;
    return x === 4 + Math.floor(y / 3) ? 1 : 0;
  };
  return { width, height, ground, depth };
}

describe('manifest', () => {
  it('reads the shipped manifest and rejects other JSON', () => {
    expect(manifest.tileSize).toBe(32);
    expect(() => readManifest({ schema: 'other' })).toThrow(/schema/);
  });
});

describe('TerrainPainter', () => {
  it('produces exactly the reference operations for a whole map with water', async () => {
    const { terrainOps } = await reference<{ terrainOps: (m: unknown, g: TerrainGrid) => Record<string, unknown>[] }>('terrain.mjs');
    const grid = sampleGrid();
    const expected = terrainOps(raw, grid);
    const ours = new TerrainPainter(manifest, 'medieval').ops(grid, { x0: 0, y0: 0, x1: grid.width, y1: grid.height });
    const asReference = ours.map((op) =>
      op.kind === 'sheet' ? { file: manifest.terrain.sheet, sx: op.sx, sy: op.sy, w: op.w, h: op.h, x: op.x, y: op.y } : { file: op.file, decal: true, x: op.x, y: op.y },
    );
    expect(asReference).toEqual(expected);
  });

  it('keeps every cell operation inside its cell, decals aside', () => {
    const grid = sampleGrid();
    const ops = new TerrainPainter(manifest, 'medieval').ops(grid, { x0: 2, y0: 2, x1: 5, y1: 5 });
    for (const op of ops) {
      if (op.kind !== 'sheet') continue;
      expect(op.x).toBeGreaterThanOrEqual(64);
      expect(op.x + op.w).toBeLessThanOrEqual(160);
    }
  });

  it('marks only the chunks around changed tiles for repainting', () => {
    const regions = dirtyRegions([{ x: 15, y: 3 }], 64, 40, 16);
    expect(regions).toEqual([
      { x0: 13, y0: 1, x1: 16, y1: 6 },
      { x0: 16, y0: 1, x1: 18, y1: 6 },
    ]);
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
