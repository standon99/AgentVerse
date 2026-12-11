import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { AssetLoader } from './asset-loader.js';
import { ART_THEME, MANIFEST_SCHEMA, readManifest, type EffectDefinition, type SpriteDefinition, type TerrainGround } from './manifest.js';
import { VillageArt } from './village-art.js';

const smoke = { id: 'smoke', file: 'smoke.png', frames: 4, frameSize: [16, 32], frameMs: 220, offset: [-8, -24] };
const raw = {
  schema: MANIFEST_SCHEMA,
  characters: {}, parts: {}, presets: {}, terrain: {}, features: {}, effects: {},
  themes: { [ART_THEME]: {} },
};

afterEach(() => vi.unstubAllGlobals());

it('accepts an optional frame duration on effects', () => {
  const effect: EffectDefinition = { file: 'water_glint.png', frameSize: [12, 6], frames: 6, frameMs: 200 };
  expect(readManifest({ ...raw, effects: { water_glint: effect } }).effects.water_glint?.frameMs).toBe(200);
});

it('accepts terrain detail and per-feature shadows', () => {
  const grass: TerrainGround = { underlay: 'dirt', detail: [{ id: 'tufts', perTile: 0.55, pieces: [{ file: 'tuft.png', size: [12, 10] }] }] };
  const tree: SpriteDefinition = { file: 'oak.png', shadow: 'shadow.tree_large' };
  const manifest = readManifest({ ...raw, terrain: { grounds: { grass } }, features: { tree } });
  expect(manifest.terrain.grounds['grass']?.detail).toEqual(grass.detail);
  expect(manifest.features['tree']?.shadow).toBe(tree.shadow);
});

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

it('loads terrain detail, building animations and water shimmer from the real manifest', async () => {
  const manifest = readManifest(JSON.parse(readFileSync(new URL('../../../../../assets/manifest.json', import.meta.url), 'utf8')));
  const loader = new AssetLoader('https://example.test/');
  vi.spyOn(loader, 'manifest').mockResolvedValue(manifest);
  const animatedSprites = [...Object.entries(manifest.buildings ?? {}), ...Object.entries(manifest.props ?? {})];
  const animations = animatedSprites.flatMap(([, definition]) => definition.animations ?? []);
  expect(manifest.buildings?.workshop?.animations?.find(({ id }) => id === 'forge_fire')).toMatchObject({ frames: 8, frameSize: [49, 18], frameMs: 120 });
  expect(manifest.props?.campfire?.animations?.map(({ id }) => id)).toEqual(['campfire_flame', 'campfire_smoke']);
  const size = (path: string) => {
    const animation = animations.find(({ file }) => file === path)
      ?? Object.values(manifest.effects).find(({ file }) => file === path);
    return { width: animation ? animation.frames * animation.frameSize[0] : 128, height: animation ? animation.frameSize[1] : 64 };
  };
  // Terrain pictures stay as images; world sprites are decoded, packed and closed.
  const requests = vi.spyOn(loader, 'image').mockImplementation(async (path) => {
    const { width, height } = size(path);
    return { naturalWidth: width, naturalHeight: height } as HTMLImageElement;
  });
  const closed: string[] = [];
  const bitmaps = vi.spyOn(loader, 'bitmap').mockImplementation(async (path) => ({ ...size(path), close: () => closed.push(path) }) as unknown as ImageBitmap);
  vi.stubGlobal('document', {
    createElement: () => ({ getContext: () => ({
      drawImage: () => {},
      getImageData: () => ({ data: new Uint8ClampedArray() }),
    }) }),
  });
  const { sprites, decals } = await VillageArt.load(loader, new Map());
  for (const [id, width, height, frameMs, count] of [['water_glint', 12, 6, 200, 6], ['water_wave', 20, 5, 240, 6], ['subagent_ghost', 16, 16, 220, 4]] as const) {
    expect(manifest.effects[id]).toEqual({ file: `world/effects/${id}.png`, frameSize: [width, height], frames: count, frameMs });
    expect(bitmaps).toHaveBeenCalledWith(`world/effects/${id}.png`);
    const frames = sprites.effect(id);
    expect(frames).toHaveLength(count);
    expect(frames[0]).toMatchObject({ w: width, h: height });
    expect(frames[count - 1]?.x).toBe(frames[0]!.x + (count - 1) * width);
  }
  const details = Object.values(manifest.terrain.grounds).flatMap((ground) => ground.detail?.flatMap((layer) => layer.pieces) ?? []);
  expect(details.length).toBeGreaterThan(0);
  for (const { file } of details) {
    expect(requests).toHaveBeenCalledWith(file);
    expect(decals.has(file)).toBe(true);
  }
  for (const [id, definition] of animatedSprites) {
    for (const animation of definition.animations ?? []) {
      expect(bitmaps).toHaveBeenCalledWith(animation.file);
      const frames = sprites.buildingStrip(id, animation.id);
      expect(frames).toHaveLength(animation.frames);
      const first = frames[0]!;
      expect(first).toMatchObject({ w: animation.frameSize[0], h: animation.frameSize[1] });
      expect(frames.at(-1)?.x).toBe(first.x + (animation.frames - 1) * first.w);
    }
  }
  // Every decoded sprite picture is closed once it is in the atlas.
  expect(closed.sort()).toEqual(bitmaps.mock.calls.map(([path]) => path).sort());
});
