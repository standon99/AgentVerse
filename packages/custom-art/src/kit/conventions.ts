// The custom art kit's drawing conventions (assets/README.md, "Custom art kit"), as code.

export const TILE_SIZE = 32;

/** Footprints the kit gives canvases for. The sim accepts up to 8 by 8; art beyond 4 by 4 is not drawn to any convention. */
export const MIN_FOOTPRINT = 1;
export const MAX_FOOTPRINT = 4;

export interface Footprint {
  /** Tiles across (east-west). */
  readonly w: number;
  /** Tiles deep (north-south). */
  readonly h: number;
}

/**
 * Canvas height class: `flat` for ground-level pieces (rugs, fields), `standard` for props and
 * one-storey buildings, `tall` for towers, trees and big roofs.
 */
export type CanvasSize = 'flat' | 'standard' | 'tall';
export const CANVAS_SIZES: readonly CanvasSize[] = ['flat', 'standard', 'tall'];

export interface Canvas {
  readonly width: number;
  readonly height: number;
  /** The sprite pixel placed on the bottom-centre of the footprint's bottom-left tile. */
  readonly anchor: { readonly x: number; readonly y: number };
  /** Depth-sort line: the footprint's bottom edge. */
  readonly sortY: number;
}

export function isFootprint(f: unknown): f is Footprint {
  if (typeof f !== 'object' || f === null) return false;
  const { w, h } = f as { w?: unknown; h?: unknown };
  return [w, h].every((v) => typeof v === 'number' && Number.isInteger(v) && v >= MIN_FOOTPRINT && v <= MAX_FOOTPRINT);
}

export function footprintLabel(f: Footprint): string {
  return `${f.w}x${f.h}`;
}

/**
 * Canvas for a footprint (manifest `customArt.conventions.canvas`): width is the footprint's width
 * in tiles; `flat` is exactly the footprint's depth; `standard` reaches one tile further north;
 * `tall` reaches two (one-tile-deep and two-tile-deep pieces) or three tiles further for wide ones
 * (3 and 4 tiles across), whose roofs and towers need the room.
 */
export function canvasFor(footprint: Footprint, size: CanvasSize): Canvas {
  const width = footprint.w * TILE_SIZE;
  const flat = footprint.h * TILE_SIZE;
  const tallExtra = footprint.w >= 3 ? 3 : 2;
  const height = size === 'flat' ? flat : size === 'standard' ? flat + TILE_SIZE : flat + tallExtra * TILE_SIZE;
  return { width, height, ...anchorFor(height) };
}

/**
 * The kit's anchor rule: x = 16 (the bottom-centre of the bottom-left tile, as the image starts at
 * the footprint's left edge) and y = the last row; the sort line is the anchor row, as nothing
 * hangs in front of a custom piece.
 */
export function anchorFor(height: number): { anchor: { x: number; y: number }; sortY: number } {
  return { anchor: { x: TILE_SIZE / 2, y: height - 1 }, sortY: height - 1 };
}

/** The size class whose canvas is this tall for the footprint, if any. */
export function sizeForHeight(footprint: Footprint, height: number): CanvasSize | undefined {
  return CANVAS_SIZES.find((s) => canvasFor(footprint, s).height === height);
}

/** Every footprint the kit has canvases for, row by row (1x1, 1x2, ... 4x4). */
export function allFootprints(): Footprint[] {
  const out: Footprint[] = [];
  for (let w = MIN_FOOTPRINT; w <= MAX_FOOTPRINT; w++) for (let h = MIN_FOOTPRINT; h <= MAX_FOOTPRINT; h++) out.push({ w, h });
  return out;
}

/**
 * The conventions in plain words, shared by the model's prompt and the UI's help text so they
 * never drift apart.
 */
export const CONVENTION_TEXT: readonly string[] = [
  'Top-down three-quarter view, as in classic 16-bit RPG towns: you see the front face of a thing and a little of its top. Objects stand on their footprint at the bottom of the canvas and grow upward into the tiles behind them.',
  'Light comes from the upper left: tops and left faces are lit (lighter ramp steps); right faces and undersides are one or two steps darker; shadows fall to the lower right.',
  'A one-pixel outline in the darkest outline colour runs around the whole silhouette. Inside the shape, seams and edges use one ramp step darker than the fill (selective outline), not the outline colour everywhere.',
  'No anti-aliasing and no partial transparency: every pixel is one palette colour or fully transparent.',
  'Shade each material with 3 to 5 steps of one ramp. Do not invent colours.',
  'Keep a one-pixel transparent margin on the left, right and top edges so the outline is never cut off. The bottom of the object touches the ground line near the bottom of the canvas.',
  'Sizes: a one-tile prop is 32 to 64 pixels tall, a tree 96 to 144, a one-storey building about one tile taller than its footprint, a tower two or more tiles taller.',
];
