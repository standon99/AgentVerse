import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { AssetLoader } from './asset-loader.js';
import { LookComposer } from './look-composer.js';
import { readManifest, SHEET_DIRECTIONS, type Look } from './manifest.js';

const repo = resolve(import.meta.dirname, '../../../../..');
const raw: unknown = JSON.parse(readFileSync(resolve(repo, 'assets/manifest.json'), 'utf8'));
const manifest = readManifest(raw);

interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

class PartImage {
  static reads: string[] = [];
  static broken = '';
  src = '';
  readonly width = 576;
  readonly height = 1792;
  readonly naturalWidth = this.width;
  readonly naturalHeight = this.height;
  readonly data = new Uint8Array(this.width * this.height * 4);

  async decode(): Promise<void> {
    PartImage.reads.push(this.src);
    if (this.src === PartImage.broken) throw new Error('Cannot decode');
    const lane = [...this.src].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % 11;
    const skin = manifest.characters.materials['body']?.ramps['light']?.[0] ?? '#ffffff';
    const rgb = Number.parseInt(skin.replace('#', ''), 16);
    for (let y = 0; y < this.height; y += 64) {
      for (let x = 0; x < this.width; x += 64) {
        const index = ((y + 1) * this.width + x + lane) * 4;
        this.data.set([rgb >> 16, (rgb >> 8) & 255, rgb & 255, 255, x / 64, y / 64, lane, 255], index);
      }
    }
  }
}

// The fixture uses opaque or transparent pixels, so the canvas double only needs those two cases.
class TestCanvas {
  width = 0;
  height = 0;
  private pixels: Uint8ClampedArray | undefined;

  get data(): Uint8ClampedArray {
    return this.pixels ??= new Uint8ClampedArray(this.width * this.height * 4);
  }

  getContext() {
    return {
      drawImage: (source: Pixels, ...coordinates: number[]) => {
        const [sx, sy, w, h, dx, dy] = coordinates.length === 2
          ? [0, 0, source.width, source.height, coordinates[0]!, coordinates[1]!]
          : coordinates as [number, number, number, number, number, number];
        for (let row = 0; row < h; row++) {
          for (let col = 0; col < w; col++) {
            const from = ((row + sy) * source.width + col + sx) * 4;
            if (source.data[from + 3] !== 255) continue;
            const to = ((row + dy) * this.width + col + dx) * 4;
            this.data.set(source.data.subarray(from, from + 4), to);
          }
        }
      },
      getImageData: (x: number, y: number, width: number, height: number) => {
        const pixels = new Uint8ClampedArray(width * height * 4);
        for (let row = 0; row < height; row++) {
          const start = ((y + row) * this.width + x) * 4;
          pixels.set(this.data.subarray(start, start + width * 4), row * width * 4);
        }
        return { data: pixels };
      },
      putImageData: (pixels: { data: Uint8ClampedArray }) => this.data.set(pixels.data),
    };
  }
}

function setup() {
  PartImage.reads = [];
  PartImage.broken = '';
  const canvases: TestCanvas[] = [];
  vi.stubGlobal('Image', PartImage);
  vi.stubGlobal('document', {
    createElement: () => {
      const canvas = new TestCanvas();
      canvases.push(canvas);
      return canvas;
    },
  });
  const loader = new AssetLoader('https://assets.invalid/');
  return { canvases, loader, composer: new LookComposer(manifest, loader) };
}

afterEach(() => vi.unstubAllGlobals());

it('matches reference strip pixels for three presets and shares source decodes only while composing', async () => {
  const { composer, loader, canvases } = setup();
  const picks = ['villager', 'farmer', 'chef'].map((preset) => manifest.presets[preset]!.look);
  const strips = await Promise.all(picks.map((look) => composer.composeStrips(look, ['walk'])));
  expect(PartImage.reads.length).toBeGreaterThan(0);
  expect(new Set(PartImage.reads).size).toBe(PartImage.reads.length);
  expect(loader['parts'].size).toBe(0);
  expect(loader['images'].size).toBe(0);
  expect(canvases.filter((canvas) => canvas.width !== 0 || canvas.height !== 0)).toHaveLength(picks.length);

  const { composeFrame } = await import(/* @vite-ignore */ pathToFileURL(resolve(repo, 'tools/asset-pipeline/runtime/compose.mjs')).href) as {
    composeFrame: (manifest: unknown, look: Look, animation: string, direction: string, frame: number, load: (file: string) => Pixels) => Pixels;
  };
  const sources = new Map<string, PartImage>();
  const reads = PartImage.reads.length;
  for (const [index, look] of picks.entries()) {
    const strip = strips[index]!.get('walk')!;
    for (const [row, direction] of SHEET_DIRECTIONS.entries()) {
      for (const [frameIndex, cell] of strip.frameToCell.entries()) {
        const frame = strip.frames[row]![cell]!;
        const expected = composeFrame(raw, look, 'walk', direction, frameIndex, (file) => {
          let image = sources.get(file);
          if (!image) {
            image = new PartImage();
            image.src = new URL(file, 'https://assets.invalid/').href;
            void image.decode();
            sources.set(file, image);
          }
          return image;
        });
        const actual = frame.canvas.getContext('2d')!.getImageData(frame.x, frame.y, frame.size, frame.size);
        expect(Buffer.from(actual.data).equals(Buffer.from(expected.data))).toBe(true);
      }
    }
  }
  expect(PartImage.reads.length).toBeGreaterThan(reads);
  PartImage.reads = [];
  await composer.composeStrips(picks[0]!, ['idle']);
  expect(PartImage.reads.length).toBeGreaterThan(0);
  expect(loader['parts'].size).toBe(0);
});

it('releases leased images and all canvases if composition fails after drawing starts', async () => {
  const { composer, loader, canvases } = setup();
  const look = manifest.presets['villager']!.look;
  await composer.composeStrips(look, ['walk']);
  PartImage.broken = PartImage.reads.at(-1)!;
  canvases.length = 0;
  await expect(composer.composeStrips(look, ['walk'])).rejects.toThrow('Could not load');
  expect(loader['parts'].size).toBe(0);
  expect(canvases.length).toBeGreaterThan(1);
  expect(canvases.every((canvas) => canvas.width === 0 && canvas.height === 0)).toBe(true);
});
