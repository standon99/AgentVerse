import { RenderTexture, Texture } from 'pixi.js';
import { expect, it, vi } from 'vitest';
import type { Camera } from '../game/camera.js';
import { VillageScene } from './village-scene.js';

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
  try {
    apply(2);
    expect(create).not.toHaveBeenCalled();
    apply(1.5);
    apply(1.25);
    expect(create).toHaveBeenCalledTimes(1);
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
  }
});
