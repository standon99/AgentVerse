import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { AssetLoader } from './asset-loader.js';
import { ART_THEME, MANIFEST_SCHEMA, readManifest } from './manifest.js';
import { WorldSprites } from './world-sprites.js';

const smoke = { id: 'smoke', file: 'smoke.png', frames: 4, frameSize: [16, 32], frameMs: 220, offset: [-8, -24] };
const raw = {
  schema: MANIFEST_SCHEMA,
  characters: {}, parts: {}, presets: {}, terrain: {}, features: {}, effects: {},
  themes: { [ART_THEME]: {} },
};

afterEach(() => vi.unstubAllGlobals());

it('accepts optional building animations with negative offsets', () => {
  const manifest = readManifest({ ...raw, buildings: { shop: {}, workshop: { animations: [smoke] } } });
  expect(manifest.buildings?.workshop?.animations).toEqual([smoke]);
  expect(manifest.buildings?.shop?.animations).toBeUndefined();
});

it.each([
  { animations: {} },
  { animations: [null] },
  { animations: [{ ...smoke, id: '' }] },
  { animations: [{ ...smoke, file: undefined }] },
  { animations: [{ ...smoke, frames: 0 }] },
  { animations: [{ ...smoke, frames: 1.5 }] },
  { animations: [{ ...smoke, frameSize: [16, 0] }] },
  { animations: [{ ...smoke, frameSize: [16] }] },
  { animations: [{ ...smoke, frameMs: Infinity }] },
  { animations: [{ ...smoke, frameMs: -1 }] },
  { animations: [{ ...smoke, offset: [0, '1'] }] },
  { animations: [{ ...smoke, offset: [0, 1, 2] }] },
  { animations: [smoke, smoke] },
])('rejects malformed or duplicate building animation entries (%#)', (definition) => {
  expect(() => readManifest({ ...raw, buildings: { workshop: definition } })).toThrow(/invalid animations for "workshop"/);
});

it('requests and packs every animation strip named in the real manifest', async () => {
  const manifest = readManifest(JSON.parse(readFileSync(new URL('../../../../../assets/manifest.json', import.meta.url), 'utf8')));
  const loader = new AssetLoader('https://example.test/');
  const buildings = Object.entries(manifest.buildings ?? {});
  const animations = buildings.flatMap(([, definition]) => definition.animations ?? []);
  expect(animations.length).toBeGreaterThan(0);
  const requests = vi.spyOn(loader, 'image').mockImplementation(async (path) => {
    const animation = animations.find(({ file }) => file === path);
    return {
      naturalWidth: animation ? animation.frames * animation.frameSize[0] : 128,
      naturalHeight: animation ? animation.frameSize[1] : 64,
    } as HTMLImageElement;
  });
  vi.stubGlobal('document', {
    createElement: () => ({ getContext: () => ({
      drawImage: () => {},
      getImageData: () => ({ data: new Uint8ClampedArray() }),
    }) }),
  });
  const sprites = await WorldSprites.build(manifest, loader, new Map());
  for (const [id, definition] of buildings) {
    for (const animation of definition.animations ?? []) {
      expect(requests).toHaveBeenCalledWith(animation.file);
      const frames = sprites.buildingStrip(id, animation.id);
      expect(frames).toHaveLength(animation.frames);
      const first = frames[0]!;
      expect(first).toMatchObject({ w: animation.frameSize[0], h: animation.frameSize[1] });
      expect(frames.at(-1)?.x).toBe(first.x + (animation.frames - 1) * first.w);
    }
  }
});
