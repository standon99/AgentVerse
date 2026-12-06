import type { AssetLoader } from './asset-loader.js';
import { colorMapFor, colorMapKey, drawCalls, stripLayout, withTool, type Rgb } from './look-layout.js';
import { SHEET_DIRECTIONS, type AssetManifest, type Look, type SheetDirection } from './manifest.js';

/** One composed villager picture inside an atlas canvas. Created once per cell, so it can key caches. */
export interface FrameRef {
  readonly canvas: HTMLCanvasElement;
  readonly x: number;
  readonly y: number;
  readonly size: number;
  /** Where the feet are inside the frame, in pixels. */
  readonly footX: number;
  readonly footY: number;
}

/** Animations every villager needs at once; tool animations are composed the first time they are used. */
const EAGER = ['idle', 'walk', 'sit', 'hop', 'emote'] as const;
/** The part that draws a villager's ground shadow. */
const SHADOW_PART = 'body.shadow';
/** Feet sit at about this row of a 64-pixel frame, centred (assets/README.md). */
const FOOT_Y_IN_64 = 61;

interface Strip {
  readonly frames: readonly (readonly FrameRef[])[];
  readonly frameToCell: readonly number[];
}

/**
 * All the pictures of one look, composed from its layered parts with their colour ramps applied.
 * The everyday animations share one canvas per look; each tool animation gets its own canvas the
 * first time a villager with this look uses that tool.
 */
export class LookSheet {
  private readonly strips = new Map<string, Strip>();
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    readonly preset: string,
    private readonly look: Look,
    private readonly composer: LookComposer,
  ) {}

  /** The picture for a frame of an animation, or undefined while it is still being composed. */
  frame(animation: string, tool: string | null, direction: SheetDirection, frameIndex: number, prop: string | null = null): FrameRef | undefined {
    const strip = this.strips.get(stripKey(animation, tool, prop));
    if (!strip) {
      this.prepare(animation, tool, prop);
      return undefined;
    }
    const cell = strip.frameToCell[frameIndex] ?? 0;
    return strip.frames[SHEET_DIRECTIONS.indexOf(direction)]?.[cell];
  }

  /** Starts composing an animation if it is not ready yet. */
  prepare(animation: string, tool: string | null, prop: string | null = null): Promise<void> {
    const key = stripKey(animation, tool, prop);
    if (this.strips.has(key)) return Promise.resolve();
    let pending = this.pending.get(key);
    if (!pending) {
      pending = this.composer
        .composeStrips(withTool(this.look, tool), [animation], prop)
        .then((strips) => {
          const strip = strips.get(animation);
          if (strip) this.strips.set(key, strip);
        })
        .catch((error: unknown) => console.error(`Could not compose ${animation} for ${this.preset}`, error));
      this.pending.set(key, pending);
    }
    return pending;
  }

  /**
   * A frame of the look split in two: the body without its ground shadow, or the shadow alone.
   * Used while the villager is carried, so the body can be lifted off its shadow. Undefined
   * while it is being composed, the first time.
   */
  splitFrame(part: 'body' | 'shadow', animation: string, direction: SheetDirection, frameIndex: number): FrameRef | undefined {
    const key = `${part}:${animation}`;
    const strip = this.strips.get(key);
    if (!strip) {
      if (!this.pending.has(key)) {
        const look = { ...this.look, parts: this.look.parts.filter((p) => (p.part === SHADOW_PART) === (part === 'shadow')) };
        this.pending.set(
          key,
          this.composer
            .composeStrips(look, [animation])
            .then((strips) => {
              const composed = strips.get(animation);
              if (composed) this.strips.set(key, composed);
            })
            .catch((error: unknown) => console.error(`Could not compose the ${part} of ${this.preset}`, error)),
        );
      }
      return undefined;
    }
    const cell = strip.frameToCell[frameIndex] ?? 0;
    return strip.frames[SHEET_DIRECTIONS.indexOf(direction)]?.[cell];
  }

  /** @internal Used by the composer to install the eagerly composed strips. */
  install(animation: string, strip: Strip): void {
    this.strips.set(stripKey(animation, null), strip);
  }
}

function stripKey(animation: string, tool: string | null, prop: string | null = null): string {
  return `${animation}|${tool ?? ''}${prop === null ? '' : `|${prop}`}`;
}

/**
 * Composes villager looks on canvases: draws each part's layers in order, recolouring each part
 * sheet once (the colour substitution is per pixel, so it is done on the whole sheet and the
 * result shared by every look with the same part and colours). Work yields between layers so a
 * village of looks composes without freezing the page.
 */
export class LookComposer {
  private readonly sheets = new Map<string, Promise<LookSheet>>();
  private readonly recoloured = new Map<string, Promise<CanvasImageSource>>();

  constructor(
    private readonly manifest: AssetManifest,
    private readonly loader: AssetLoader,
  ) {}

  /** The sheet of a preset look, composing it the first time. Unknown presets get the plain villager. */
  sheet(preset: string): Promise<LookSheet> {
    const id = this.manifest.presets[preset] ? preset : 'villager';
    let pending = this.sheets.get(id);
    if (!pending) {
      pending = this.composeLook(id);
      this.sheets.set(id, pending);
    }
    return pending;
  }

  private async composeLook(preset: string): Promise<LookSheet> {
    const definition = this.manifest.presets[preset];
    if (!definition) {
      throw new Error(`No preset look ${preset}`);
    }
    const sheet = new LookSheet(preset, definition.look, this);
    const strips = await this.composeStrips(definition.look, EAGER);
    for (const [animation, strip] of strips) sheet.install(animation, strip);
    return sheet;
  }

  /** Composes animations into one canvas: each a band of four direction rows by its distinct pictures. */
  async composeStrips(look: Look, animations: readonly string[], prop: string | null = null): Promise<Map<string, Strip>> {
    const C = this.manifest.characters;
    // A prop (the book) is an overlay drawn after every layer of the frame, at the frame's top-left.
    const overlay = prop === null ? undefined : C.props?.[prop];
    const overlayImage = overlay ? await this.loader.image(overlay.file) : undefined;
    const plans = animations.flatMap((name) => {
      const anim = C.animations[name];
      return anim ? [{ name, anim, layout: stripLayout(anim) }] : [];
    });
    const width = Math.max(1, ...plans.map((p) => p.layout.cells.length * p.anim.frameSize));
    const height = Math.max(1, plans.reduce((sum, p) => sum + SHEET_DIRECTIONS.length * p.anim.frameSize, 0));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas is not available');
    context.imageSmoothingEnabled = false;

    const result = new Map<string, Strip>();
    let top = 0;
    for (const { name, anim, layout } of plans) {
      const size = anim.frameSize;
      const offset = (size - C.sheet.frameSize) / 2;
      const frames: FrameRef[][] = [];
      for (let row = 0; row < SHEET_DIRECTIONS.length; row++) {
        const direction = SHEET_DIRECTIONS[row] as SheetDirection;
        const cells: FrameRef[] = [];
        for (let cell = 0; cell < layout.cells.length; cell++) {
          const x = cell * size;
          const y = top + row * size;
          const { calls } = drawCalls(this.manifest, look, name, direction, layout.cells[cell] ?? 0);
          for (const call of calls) {
            const source = await this.recolour(call.file, colorMapFor(this.manifest, call.part, call.entry, look));
            context.drawImage(source, call.sx, call.sy, call.w, call.h, x + call.dx, y + call.dy, call.w, call.h);
          }
          if (overlay && overlayImage) {
            // The overlay's column is the villager frame's own (its sit pose), its row the direction.
            const col = anim.frames[layout.cells[cell] ?? 0]?.col ?? 0;
            const rowIndex = Math.max(0, overlay.rows.indexOf(direction));
            context.drawImage(overlayImage, col * overlay.frameSize, rowIndex * overlay.frameSize, overlay.frameSize, overlay.frameSize, x + offset, y + offset, overlay.frameSize, overlay.frameSize);
          }
          cells.push({ canvas, x, y, size, footX: offset + C.sheet.frameSize / 2, footY: offset + FOOT_Y_IN_64 });
        }
        frames.push(cells);
      }
      result.set(name, { frames, frameToCell: layout.frameToCell });
      top += SHEET_DIRECTIONS.length * size;
      // Let the page draw and handle input between animations.
      await nextTask();
    }
    return result;
  }

  /** A part sheet with its colours substituted, shared between looks. */
  private recolour(file: string, map: readonly (readonly [Rgb, Rgb])[]): Promise<CanvasImageSource> {
    const key = `${file}#${colorMapKey(map)}`;
    let pending = this.recoloured.get(key);
    if (!pending) {
      pending = this.loader.image(file).then((image) => (map.length === 0 ? image : recolourImage(image, map)));
      this.recoloured.set(key, pending);
    }
    return pending;
  }
}

/** Replaces each colour of the map in every opaque pixel, matching each channel within one step. */
function recolourImage(image: HTMLImageElement, map: readonly (readonly [Rgb, Rgb])[]): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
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
  return canvas;
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
