import type { AssetLoader } from './asset-loader.js';
import type { AssetManifest } from './manifest.js';
import { shelfPack } from './shelf-pack.js';

export interface AtlasFrame {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const ATLAS_WIDTH = 1024;

/**
 * Every world sprite in one canvas: trees, rocks, bushes, the dam, effect strips and the status
 * markers. One texture for all of them lets the GPU draw the whole depth-sorted layer in very few
 * batches. The pixels are also kept for hit tests, so right-clicking a tree's canopy finds the
 * tree but clicking the transparent air beside it does not.
 */
export class WorldSprites {
  private constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly frames: ReadonlyMap<string, AtlasFrame>,
    private readonly effectStrips: ReadonlyMap<string, readonly AtlasFrame[]>,
    private readonly alpha: Uint8ClampedArray,
  ) {}

  /**
   * @param extras small pictures drawn in code (status markers), packed in by name.
   */
  static async build(manifest: AssetManifest, loader: AssetLoader, extras: ReadonlyMap<string, HTMLCanvasElement>): Promise<WorldSprites> {
    const sources: { name: string; image: CanvasImageSource; width: number; height: number }[] = [];
    const featureEntries = Object.entries(manifest.features).filter(([, def]) => def.file !== undefined);
    const featureImages = await Promise.all(featureEntries.map(([, def]) => loader.image(def.file as string)));
    featureEntries.forEach(([name], i) => {
      const image = featureImages[i] as HTMLImageElement;
      sources.push({ name, image, width: image.naturalWidth, height: image.naturalHeight });
    });
    const effectEntries = Object.entries(manifest.effects);
    const effectImages = await Promise.all(effectEntries.map(([, def]) => loader.image(def.file)));
    effectEntries.forEach(([name], i) => {
      const image = effectImages[i] as HTMLImageElement;
      sources.push({ name: `effect:${name}`, image, width: image.naturalWidth, height: image.naturalHeight });
    });
    for (const [name, canvas] of extras) {
      sources.push({ name, image: canvas, width: canvas.width, height: canvas.height });
    }

    const { placements, height } = shelfPack(sources, ATLAS_WIDTH);
    const canvas = document.createElement('canvas');
    canvas.width = ATLAS_WIDTH;
    canvas.height = Math.max(1, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('2D canvas is not available');
    const frames = new Map<string, AtlasFrame>();
    sources.forEach((source, i) => {
      const at = placements[i];
      if (!at) return;
      context.drawImage(source.image, at.x, at.y);
      frames.set(source.name, { x: at.x, y: at.y, w: source.width, h: source.height });
    });

    const effectStrips = new Map<string, AtlasFrame[]>();
    for (const [name, def] of effectEntries) {
      const strip = frames.get(`effect:${name}`);
      if (!strip) continue;
      const [w, h] = def.frameSize;
      effectStrips.set(
        name,
        Array.from({ length: def.frames }, (_, k) => ({ x: strip.x + k * w, y: strip.y, w, h })),
      );
    }
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const alpha = new Uint8ClampedArray(canvas.width * canvas.height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3] ?? 0;
    return new WorldSprites(canvas, frames, effectStrips, alpha);
  }

  frame(name: string): AtlasFrame | undefined {
    return this.frames.get(name);
  }

  effect(name: string): readonly AtlasFrame[] {
    return this.effectStrips.get(name) ?? [];
  }

  /** Whether the pixel at (px, py) inside a frame is visibly painted. */
  opaqueAt(frame: AtlasFrame, px: number, py: number): boolean {
    const x = Math.floor(px);
    const y = Math.floor(py);
    if (x < 0 || y < 0 || x >= frame.w || y >= frame.h) return false;
    return (this.alpha[(frame.y + y) * this.canvas.width + frame.x + x] ?? 0) > 24;
  }
}
