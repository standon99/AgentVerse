import { PALETTE_COLOURS, RAMP_DATA, RAMP_ORDER } from './palette-data.js';

/** An opaque colour as 0-255 channels. */
export interface Rgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** A named run of palette indices, dark to light. LPC shares colours, so an index can be in several. */
export interface Ramp {
  readonly name: string;
  readonly indices: readonly number[];
}

/**
 * The kit's master palette (measured from the LPC Revised environment art). Index 0 is transparent;
 * every other index is one opaque colour. Pieces store indices, never colours, so the whole library
 * stays on the palette by construction.
 */
export interface Palette {
  /** Bumped if the colours ever change, so stored pieces can say which palette they were drawn on. */
  readonly id: string;
  readonly transparentIndex: 0;
  /** `colours[0]` is null (transparent); the rest are `#rrggbb`. */
  readonly colours: readonly (string | null)[];
  readonly ramps: readonly Ramp[];
}

export const TRANSPARENT = 0;

export const MASTER_PALETTE: Palette = {
  id: 'lpc-revised-1',
  transparentIndex: TRANSPARENT,
  colours: PALETTE_COLOURS,
  ramps: RAMP_ORDER.map((name) => ({ name, indices: RAMP_DATA[name] ?? [] })),
};

/** Highest usable index of the master palette. */
export const MAX_INDEX = PALETTE_COLOURS.length - 1;

/** The kit's outline colour: the darkest of the outline ramp. */
export const OUTLINE_INDEX = 1;

/** Indices of the outline ramp; pixels in these count as an outline already. */
export const OUTLINE_INDICES: ReadonlySet<number> = new Set(RAMP_DATA['outline'] ?? [OUTLINE_INDEX]);

export function ramp(name: string, palette: Palette = MASTER_PALETTE): Ramp | undefined {
  return palette.ramps.find((r) => r.name === name);
}

export function isPaletteIndex(index: number, palette: Palette = MASTER_PALETTE): boolean {
  return Number.isInteger(index) && index > 0 && index < palette.colours.length && palette.colours[index] !== null;
}

export function hexToRgb(hex: string): Rgb | undefined {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (m === null) return undefined;
  return { r: parseInt(m[1] ?? '0', 16), g: parseInt(m[2] ?? '0', 16), b: parseInt(m[3] ?? '0', 16) };
}

export function rgbToHex(c: Rgb): string {
  const h = (v: number): string => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

/** The colour of a palette index, or undefined for transparent and unknown indices. */
export function colourOf(index: number, palette: Palette = MASTER_PALETTE): Rgb | undefined {
  const hex = palette.colours[index];
  return typeof hex === 'string' ? hexToRgb(hex) : undefined;
}

/** Names of every ramp an index belongs to, in palette order. */
export function rampsOf(index: number, palette: Palette = MASTER_PALETTE): string[] {
  return palette.ramps.filter((r) => r.indices.includes(index)).map((r) => r.name);
}
