import { colorMapKey, type Rgb } from './look-layout.js';
import type { AssetLoader } from './asset-loader.js';

/** Owns the source leases and recoloured canvases for one composition. */
export class PartColours {
  private readonly sources = new Map<string, ReturnType<AssetLoader['borrowPart']>>();
  private readonly recoloured = new Map<string, CanvasImageSource>();
  private readonly scratch: HTMLCanvasElement[] = [];

  constructor(private readonly loader: AssetLoader) {}

  /** Gets a part with the requested colours, reusing it across strips in this composition. */
  async image(file: string, map: readonly (readonly [Rgb, Rgb])[]): Promise<CanvasImageSource> {
    const key = `${file}#${colorMapKey(map)}`;
    const existing = this.recoloured.get(key);
    if (existing) return existing;
    let source = this.sources.get(file);
    if (!source) {
      source = this.loader.borrowPart(file);
      this.sources.set(file, source);
    }
    const image = await source.image;
    if (map.length === 0) return image;
    const canvas = document.createElement('canvas');
    this.scratch.push(canvas);
    recolourImage(image, canvas, map);
    this.recoloured.set(key, canvas);
    return canvas;
  }

  /** Releases temporary buffers after drawing, even when a strip fails. */
  release(): void {
    for (const canvas of this.scratch) {
      canvas.width = 0;
      canvas.height = 0;
    }
    for (const source of this.sources.values()) source.release();
    this.scratch.length = 0;
    this.sources.clear();
    this.recoloured.clear();
  }
}

/** Replaces each colour of the map in every opaque pixel, matching each channel within one step. */
function recolourImage(image: HTMLImageElement, canvas: HTMLCanvasElement, map: readonly (readonly [Rgb, Rgb])[]): void {
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('2D canvas is not available');
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i] as number;
    const g = data[i + 1] as number;
    const b = data[i + 2] as number;
    for (const [from, to] of map) {
      if (Math.abs(r - from[0]) <= 1 && Math.abs(g - from[1]) <= 1 && Math.abs(b - from[2]) <= 1) {
        data[i] = to[0];
        data[i + 1] = to[1];
        data[i + 2] = to[2];
        break;
      }
    }
  }
  context.putImageData(pixels, 0, 0);
}

