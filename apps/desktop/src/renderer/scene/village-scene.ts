// Must come before any renderer is created: the strict CSP forbids eval, which PixiJS
// otherwise uses to generate shader upload code.
import 'pixi.js/unsafe-eval';
import { Application, Container, Sprite, Texture, TextureSource, TilingSprite } from 'pixi.js';
import type { VillagerId } from '@agent-village/protocol';
import type { Camera } from '../game/camera.js';
import type { ActorPose } from '../game/villager-actor.js';
import {
  OLD_MARKER,
  SHADOW,
  SLEEP_MARKER,
  VILLAGER_FRAMES,
  drawGrassTile,
  drawPixelMap,
  type VillagerFrameName,
} from './placeholder-art.js';

type FrameTextures = Record<VillagerFrameName, Texture>;

/** One villager's display objects. */
class VillagerSprite {
  readonly root = new Container();
  private readonly shadow: Sprite;
  private readonly body: Sprite;
  private readonly sleep: Sprite;
  private readonly old: Sprite;

  constructor(
    private readonly frames: FrameTextures,
    textures: { shadow: Texture; sleep: Texture; old: Texture },
  ) {
    this.shadow = new Sprite(textures.shadow);
    this.shadow.anchor.set(0.5, 0.5);
    this.body = new Sprite(frames.stand);
    // Feet at the origin, so the container's position is where the villager stands.
    this.body.anchor.set(0.5, 1);
    this.sleep = new Sprite(textures.sleep);
    this.old = new Sprite(textures.old);
    this.old.anchor.set(0.5, 1);
    this.root.addChild(this.shadow, this.body, this.sleep, this.old);
  }

  apply(pose: ActorPose): void {
    this.root.position.set(Math.round(pose.position.x), Math.round(pose.position.y));
    // Sprites further down the screen are drawn in front.
    this.root.zIndex = pose.position.y;
    this.body.texture = this.frames[frameFor(pose)];
    this.body.position.set(pose.wobble, -pose.lift);
    this.body.scale.x = pose.facing === 'left' ? -1 : 1;
    this.sleep.visible = pose.showSleep;
    // The "z" drifts up a pixel on alternate frames.
    this.sleep.position.set(4, -22 - pose.frame);
    this.old.visible = pose.showOld;
    this.old.position.set(0, -18);
  }

  destroy(): void {
    this.root.destroy({ children: true });
  }
}

function frameFor(pose: ActorPose): VillagerFrameName {
  switch (pose.animation) {
    case 'walk':
    case 'run':
      return pose.frame === 0 ? 'walkA' : 'walkB';
    case 'busy':
      return pose.frame === 0 ? 'stand' : 'busy';
    case 'sleep':
      return 'sleep';
    case 'hop':
      return 'walkB';
    case 'stand':
      return 'stand';
  }
}

/**
 * The PixiJS side of the village: a grass field filling the window and villager sprites, drawn when `render` is
 * called. It has no timing or input of its own; the render loop and the game decide those.
 */
export class VillageScene {
  private readonly world = new Container({ sortableChildren: true });
  private readonly villagers = new Map<VillagerId, VillagerSprite>();
  /**
   * Placeholder grass that always fills the window: resized to the visible part of the world on
   * every camera change, with the pattern pinned to world coordinates so it does not slide.
   */
  private readonly ground: TilingSprite;

  private constructor(
    private readonly app: Application,
    private readonly host: HTMLElement,
    private readonly frames: FrameTextures,
    private readonly markers: { shadow: Texture; sleep: Texture; old: Texture },
  ) {
    this.ground = new TilingSprite({ texture: canvasTexture(drawGrassTile()), width: 1, height: 1 });
    this.ground.zIndex = Number.NEGATIVE_INFINITY;
    this.world.addChild(this.ground);
    app.stage.addChild(this.world);
  }

  static async create(host: HTMLElement): Promise<VillageScene> {
    // Pixel art must never be smoothed.
    TextureSource.defaultOptions.scaleMode = 'nearest';
    const app = new Application();
    await app.init({
      resizeTo: host,
      // The render loop drives frames; PixiJS's own ticker stays stopped.
      autoStart: false,
      antialias: false,
      roundPixels: true,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
      // From the theme, so a world theme recolours the canvas behind the ground as well.
      background: getComputedStyle(document.documentElement).getPropertyValue('--c-world').trim() || '#2f5d2a',
      // Input reaches the game through PointerSource only, so PixiJS's own event system,
      // accessibility overlay and filters are not loaded at all.
      skipExtensionImports: true,
    });
    app.canvas.classList.add('village-canvas');
    host.append(app.canvas);
    const frames = Object.fromEntries(
      Object.entries(VILLAGER_FRAMES).map(([name, rows]) => [name, canvasTexture(drawPixelMap(rows))]),
    ) as FrameTextures;
    const markers = {
      shadow: canvasTexture(drawPixelMap(SHADOW)),
      sleep: canvasTexture(drawPixelMap(SLEEP_MARKER)),
      old: canvasTexture(drawPixelMap(OLD_MARKER)),
    };
    return new VillageScene(app, host, frames, markers);
  }

  /** The element pointer input should be read from. */
  get surface(): HTMLElement {
    return this.host;
  }

  get viewportSize(): { width: number; height: number } {
    return { width: this.host.clientWidth, height: this.host.clientHeight };
  }

  /** Adds and removes sprites so there is exactly one per villager id. */
  syncVillagers(ids: readonly VillagerId[]): void {
    for (const [id, sprite] of this.villagers) {
      if (!ids.includes(id)) {
        sprite.destroy();
        this.villagers.delete(id);
      }
    }
    for (const id of ids) {
      if (!this.villagers.has(id)) {
        const sprite = new VillagerSprite(this.frames, this.markers);
        this.villagers.set(id, sprite);
        this.world.addChild(sprite.root);
      }
    }
  }

  setPose(id: VillagerId, pose: ActorPose): void {
    this.villagers.get(id)?.apply(pose);
  }

  applyCamera(camera: Camera): void {
    this.world.scale.set(camera.zoom);
    this.world.position.set(camera.offset.x, camera.offset.y);
    const { width, height } = this.viewportSize;
    const visible = camera.visibleWorld(width, height);
    // Whole world pixels, one pixel of overdraw on each side, so no sliver of background shows.
    const left = Math.floor(visible.minX) - 1;
    const top = Math.floor(visible.minY) - 1;
    this.ground.position.set(left, top);
    this.ground.width = Math.ceil(visible.maxX) + 1 - left;
    this.ground.height = Math.ceil(visible.maxY) + 1 - top;
    this.ground.tilePosition.set(-left, -top);
  }

  render(): void {
    this.app.render();
  }

  destroy(): void {
    this.app.destroy(true, { children: true, texture: true, textureSource: true });
  }
}

function canvasTexture(canvas: HTMLCanvasElement): Texture {
  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  return texture;
}
