import { RenderTexture, Texture } from 'pixi.js';
import { expect, it, vi } from 'vitest';
import type { Camera } from '../game/camera.js';
import { drawingResolution, VillageScene } from './village-scene.js';

it('discards the fractional render surface at whole zoom and recreates it on demand', () => {
  const first = { destroy: vi.fn() };
  const second = { destroy: vi.fn() };
  const create = vi.spyOn(RenderTexture, 'create')
    .mockReturnValueOnce(first as unknown as RenderTexture)
    .mockReturnValueOnce(second as unknown as RenderTexture);
  const transform = () => ({ scale: { set: vi.fn() }, position: { set: vi.fn() } });
  const textureSprite = { ...transform(), texture: Texture.EMPTY, visible: false };
  const scene = Object.assign(Object.create(VillageScene.prototype) as object, {
    app: { screen: { width: 600, height: 400 }, renderer: { resolution: 2 }, destroy: vi.fn() },
    sky: {},
    lamps: { container: transform() },
    fires: { container: transform() },
    world: { ...transform(), destroy: vi.fn() },
    editor: { destroy: vi.fn() },
    terrain: { destroy: vi.fn() },
    unsubscribe: vi.fn(),
    textureSprite,
  }) as unknown as VillageScene;
  const apply = (zoom: number) => scene.applyCamera({ zoom, originX: 0, originY: 0 } as Camera);
  vi.stubGlobal('devicePixelRatio', 2);
  try {
    apply(2);
    expect(create).not.toHaveBeenCalled();
    expect(scene['app'].renderer.resolution).toBe(1);
    apply(1.5);
    apply(1.25);
    expect(create).toHaveBeenCalledTimes(1);
    expect(scene['app'].renderer.resolution).toBe(2);
    expect(textureSprite.texture).toBe(first);
    apply(1);
    expect(first.destroy).toHaveBeenCalledWith(true);
    expect(textureSprite.texture).toBe(Texture.EMPTY);
    expect(textureSprite.visible).toBe(false);
    apply(1.5);
    expect(create).toHaveBeenCalledTimes(2);
    expect(textureSprite.texture).toBe(second);
    scene.destroy();
    expect(second.destroy).toHaveBeenCalledWith(true);
  } finally {
    create.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('draws at one canvas pixel per CSS pixel only where that gives the same picture', () => {
  // Whole zoom, camera on whole pixels, whole device pixels per CSS pixel: scaled up by the page.
  expect(drawingResolution(2, -320, 64, 2)).toBe(1);
  expect(drawingResolution(3, 0, 0, 3)).toBe(1);
  expect(drawingResolution(1, 5, 7, 1)).toBe(1);
  // Otherwise at the screen's own resolution.
  expect(drawingResolution(1.5, 0, 0, 2)).toBe(2);
  expect(drawingResolution(2, 0.5, 0, 2)).toBe(2);
  expect(drawingResolution(2, 0, 0, 1.5)).toBe(1.5);
  expect(drawingResolution(1, 0, 0, 1.25)).toBe(1.25);
});
