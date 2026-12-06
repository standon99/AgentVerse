import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALPHABET, decodeRows, encodeRows, indexOfChar } from '../grid/encoding.js';
import { PixelGrid } from '../grid/pixel-grid.js';
import { PaletteMatcher } from './colour-match.js';
import { allFootprints, canvasFor, footprintLabel, sizeForHeight } from './conventions.js';
import { exampleOnCanvas, WORKED_EXAMPLES } from './examples.js';
import { colourOf, MASTER_PALETTE, MAX_INDEX, rampsOf } from './palette.js';

// The kit's data lives in assets/; this package embeds it as code so it runs anywhere. These
// tests read the files (tests may touch the disk) and fail if the two ever drift apart.
const ROOT = new URL('../../../../', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('assets/manifest.json', ROOT), 'utf8')) as {
  customArt: {
    palette: { colours: (string | null)[]; ramps: Record<string, { indices: number[] }>; order: string[] };
    conventions: { canvas: Record<string, { width: number; flatHeight: number; height: number; tallHeight: number }> };
    examples: Record<string, { grid: string; anchor: [number, number]; sortY: number }>;
  };
};
const kit = manifest.customArt;

describe('the kit as code', () => {
  it('has the manifest palette and ramps, in order', () => {
    expect(MASTER_PALETTE.colours).toEqual(kit.palette.colours);
    expect(MASTER_PALETTE.ramps.map((r) => r.name)).toEqual(kit.palette.order);
    for (const r of MASTER_PALETTE.ramps) expect(r.indices).toEqual(kit.palette.ramps[r.name]?.indices);
    expect(rampsOf(14)).toEqual(['stone', 'roof', 'metal']);
  });

  it('gives every footprint the manifest canvas sizes, with the anchor on the last row at x 16', () => {
    for (const f of allFootprints()) {
      const want = kit.conventions.canvas[footprintLabel(f)];
      expect(want, footprintLabel(f)).toBeDefined();
      expect(canvasFor(f, 'flat')).toMatchObject({ width: want?.width, height: want?.flatHeight });
      expect(canvasFor(f, 'standard')).toMatchObject({ width: want?.width, height: want?.height });
      expect(canvasFor(f, 'tall')).toMatchObject({ width: want?.width, height: want?.tallHeight });
      const c = canvasFor(f, 'tall');
      expect(c.anchor).toEqual({ x: 16, y: c.height - 1 });
      expect(c.sortY).toBe(c.height - 1);
    }
    expect(sizeForHeight({ w: 2, h: 2 }, 128)).toBe('tall');
    expect(sizeForHeight({ w: 1, h: 1 }, 48)).toBeUndefined();
  });

  it('embeds the four worked examples exactly, and pads the 48-pixel ones onto the standard canvas', () => {
    expect(WORKED_EXAMPLES.map((e) => e.id).sort()).toEqual(Object.keys(kit.examples).sort());
    for (const ex of WORKED_EXAMPLES) {
      const file = JSON.parse(readFileSync(new URL(`assets/${kit.examples[ex.id]?.grid ?? ''}`, ROOT), 'utf8')) as { rows: number[][]; anchor: [number, number] };
      expect(encodeRows(PixelGrid.fromRows(file.rows))).toEqual(ex.rows);
      const onCanvas = exampleOnCanvas(ex);
      const c = canvasFor(ex.footprint, sizeForHeight(ex.footprint, onCanvas.height) ?? 'standard');
      expect([onCanvas.width, onCanvas.height]).toEqual([c.width, c.height]);
      // Padding goes on top, so the ground line and anchor stay put.
      expect(onCanvas.at(16, onCanvas.height - 1)).toBe(PixelGrid.fromRows(file.rows).at(16, file.rows.length - 1));
    }
  });

  it('encodes one character per palette index, and back', () => {
    expect(ALPHABET).toHaveLength(MAX_INDEX + 1);
    expect(new Set(ALPHABET).size).toBe(ALPHABET.length);
    expect(indexOfChar('.')).toBe(0);
    expect(indexOfChar('A')).toBe(1);
    expect(indexOfChar('w')).toBe(49);
    expect(indexOfChar('x')).toBeUndefined();
    const grid = PixelGrid.fromRows([[0, 1, 49], [26, 27, 0]]);
    const back = decodeRows(encodeRows(grid));
    expect(back.ok && back.grid.equals(grid)).toBe(true);
    expect(decodeRows(['.A', '.'])).toMatchObject({ ok: false, problems: ['row 1 has 1 characters, expected 2'] });
    expect(decodeRows(['.x'])).toMatchObject({ ok: false, problems: ['row 0, column 1: "x" is not a palette character'] });
  });

  it('matches colours perceptually: exact palette colours map to themselves, near ones to the closest', () => {
    const m = new PaletteMatcher();
    for (let i = 1; i <= MAX_INDEX; i++) {
      const c = colourOf(i);
      if (c === undefined) continue;
      const hit = m.nearest(c);
      expect(colourOf(hit.index)).toEqual(c);
      expect(hit.distance).toBe(0);
    }
    // A saturated green photo pixel lands on a palette green, not on a grey.
    expect(rampsOf(m.nearest({ r: 60, g: 140, b: 40 }).index).some((r) => r === 'grass' || r === 'foliage')).toBe(true);
    expect(m.nearest({ r: 255, g: 255, b: 255 }).index).toBe(49);
  });
});
