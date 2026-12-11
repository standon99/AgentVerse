import type { AssetLoader } from './asset-loader.js';
import { animationRect } from './building-animations.js';
import { effectLayout, visualCentre } from './effect-layout.js';
import type { AssetManifest } from './manifest.js';
import { shelfPack } from './shelf-pack.js';

export interface AtlasFrame {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const ATLAS_WIDTH = 1024;

/** The sheet name that stands for an animal's shadow, where a variant name would go. */
export const SHADOW = 'shadow';

function animalSheetName(species: string, variant: string): string {
  return `animal:${species}:${variant}`;
}

function buildingStripName(buildingId: string, animationId: string): string {
  return `building-animation:${JSON.stringify([buildingId, animationId])}`;
}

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
    private readonly effectCentres: ReadonlyMap<string, { x: number; y: number }>,
    private readonly strips: ReadonlyMap<string, readonly AtlasFrame[]>,
    private readonly alpha: Uint8ClampedArray,
  ) {}

  /**
   * @param extras small pictures drawn in code (status markers), packed in by name.
   */
  static async build(manifest: AssetManifest, loader: AssetLoader, extras: ReadonlyMap<string, HTMLCanvasElement>): Promise<WorldSprites> {
    // Each picture is decoded only to be copied into the atlas, then closed (see AssetLoader.bitmap),
    // also one that arrives after packing has failed.
    const decoded: ImageBitmap[] = [];
    let done = false;
    const load = async (file: string): Promise<ImageBitmap> => {
      const image = await loader.bitmap(file);
      if (done) image.close();
      else decoded.push(image);
      return image;
    };
    try {
      return await WorldSprites.pack(manifest, extras, load);
    } finally {
      done = true;
      for (const image of decoded) image.close();
    }
  }

  private static async pack(manifest: AssetManifest, extras: ReadonlyMap<string, HTMLCanvasElement>, load: (file: string) => Promise<ImageBitmap>): Promise<WorldSprites> {
    const sources: { name: string; image: CanvasImageSource; width: number; height: number }[] = [];
    // Features, buildings and props share one atlas; their ids do not collide.
    const featureEntries = [...Object.entries(manifest.features), ...Object.entries(manifest.buildings ?? {}), ...Object.entries(manifest.props ?? {})].filter(([, def]) => def.file !== undefined);
    const featureImages = await Promise.all(featureEntries.map(([, def]) => load(def.file as string)));
    featureEntries.forEach(([name], i) => {
      const image = featureImages[i] as ImageBitmap;
      sources.push({ name, image, width: image.width, height: image.height });
    });
    const animationEntries = featureEntries.flatMap(([id, definition]) =>
      (definition.animations ?? []).map((animation) => ({ name: buildingStripName(id, animation.id), animation })),
    );
    const animationSources = await Promise.all(animationEntries.map(async ({ name, animation }) => {
      const image = await load(animation.file);
      return { name, image, width: image.width, height: image.height };
    }));
    sources.push(...animationSources);
    // Animals: one sheet per colour variant and one shadow sheet per kind.
    const animalEntries = Object.entries(manifest.animals ?? {}).flatMap(([species, animal]) => [
      ...Object.entries(animal.variants).map(([variant, v]) => ({ name: animalSheetName(species, variant), file: v.file })),
      { name: animalSheetName(species, SHADOW), file: animal.shadow.file },
    ]);
    const animalImages = await Promise.all(animalEntries.map((entry) => load(entry.file)));
    animalEntries.forEach((entry, i) => {
      const image = animalImages[i] as ImageBitmap;
      sources.push({ name: entry.name, image, width: image.width, height: image.height });
    });
    const effectEntries = Object.entries(manifest.effects);
    const effectImages = await Promise.all(effectEntries.map(([, def]) => load(def.file)));
    effectEntries.forEach(([name], i) => {
      const image = effectImages[i] as ImageBitmap;
      sources.push({ name: `effect:${name}`, image, width: image.width, height: image.height });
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
    const effectCentres = new Map<string, { x: number; y: number }>();
    for (const [name, def] of effectEntries) {
      const strip = frames.get(`effect:${name}`);
      if (!strip) continue;
      const { frameW, frameH, count } = effectLayout(name, def);
      effectStrips.set(
        name,
        Array.from({ length: count }, (_, k) => ({ x: strip.x + k * frameW, y: strip.y, w: frameW, h: frameH })),
      );
      // The painted pixels of all frames together, so every frame is pinned by the same point.
      const bounds = { x0: frameW, y0: frameH, x1: -1, y1: -1 };
      const painted = context.getImageData(strip.x, strip.y, strip.w, strip.h).data;
      for (let y = 0; y < strip.h; y++) {
        for (let x = 0; x < frameW * count && x < strip.w; x++) {
          if ((painted[(y * strip.w + x) * 4 + 3] ?? 0) <= 24) continue;
          const inFrame = x % frameW;
          bounds.x0 = Math.min(bounds.x0, inFrame);
          bounds.x1 = Math.max(bounds.x1, inFrame);
          bounds.y0 = Math.min(bounds.y0, y);
          bounds.y1 = Math.max(bounds.y1, y);
        }
      }
      effectCentres.set(name, bounds.x1 < 0 ? { x: Math.round(frameW / 2), y: Math.round(frameH / 2) } : visualCentre(bounds));
    }
    // An animated prop (the fountain) is packed as its whole strip. Everyone who asks for it by
    // name gets its first frame, as a still picture; `strip` has all of them for the scene to play.
    const strips = new Map<string, AtlasFrame[]>();
    for (const [name, def] of featureEntries) {
      const whole = frames.get(name);
      if (!whole || !def.frameSize || !def.frames || def.frames < 2) continue;
      const [frameW, frameH] = def.frameSize;
      strips.set(
        name,
        Array.from({ length: def.frames }, (_, k) => ({ x: whole.x + k * frameW, y: whole.y, w: frameW, h: frameH })),
      );
      frames.set(name, strips.get(name)?.[0] as AtlasFrame);
    }
    for (const { name, animation } of animationEntries) {
      const whole = frames.get(name);
      if (!whole) continue;
      strips.set(name, Array.from({ length: animation.frames }, (_, index) => {
        const { sx, sy, w, h } = animationRect(animation, index);
        return { x: whole.x + sx, y: whole.y + sy, w, h };
      }));
    }
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    const alpha = new Uint8ClampedArray(canvas.width * canvas.height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = pixels[i * 4 + 3] ?? 0;
    return new WorldSprites(canvas, frames, effectStrips, effectCentres, strips, alpha);
  }

  frame(name: string): AtlasFrame | undefined {
    return this.frames.get(name);
  }

  /** Every frame of an animated prop (the fountain), in order; empty for one that does not animate. */
  strip(name: string): readonly AtlasFrame[] {
    return this.strips.get(name) ?? [];
  }

  /** Every frame of one building overlay, in order. */
  buildingStrip(buildingId: string, animationId: string): readonly AtlasFrame[] {
    return this.strip(buildingStripName(buildingId, animationId));
  }

  /** A colour variant's sheet of an animal (`SHADOW` for its shadow sheet), as one rectangle of the atlas. */
  animalSheet(species: string, variant: string): AtlasFrame | undefined {
    return this.frames.get(animalSheetName(species, variant));
  }

  effect(name: string): readonly AtlasFrame[] {
    return this.effectStrips.get(name) ?? [];
  }

  /** The pixel of an effect's frame that belongs on the centre of its tile (the middle of what is painted). */
  effectCentre(name: string): { readonly x: number; readonly y: number } | undefined {
    return this.effectCentres.get(name);
  }

  /** Whether the pixel at (px, py) inside a frame is visibly painted. */
  opaqueAt(frame: AtlasFrame, px: number, py: number): boolean {
    const x = Math.floor(px);
    const y = Math.floor(py);
    if (x < 0 || y < 0 || x >= frame.w || y >= frame.h) return false;
    return (this.alpha[(frame.y + y) * this.canvas.width + frame.x + x] ?? 0) > 24;
  }
}
