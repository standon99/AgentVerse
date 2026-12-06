import type { PlaceableCategory, SeededRandom } from '@agent-village/sim';
import type { CanvasSize, Footprint } from '../../kit/conventions.js';
import type { BuildSpec } from '../../piece/piece.js';
import type { ClothName, MaterialName } from './materials.js';
import type { Painter } from './painter.js';

/** What the request asked for, beyond which archetype: colours, material, extras and size words. */
export interface Style {
  /** Every word of the request, lower case. */
  readonly words: ReadonlySet<string>;
  /** Colours named for the main thing, in the order given. */
  readonly cloths: readonly ClothName[];
  /** Material named for the main thing. */
  readonly material?: MaterialName;
  /** A flag or banner asked for on top of the main thing ("a red flag on a stone tower"), with its colours. */
  readonly flag?: { readonly cloths: readonly ClothName[] };
  readonly scale: 'small' | 'normal' | 'big';
}

export interface DrawContext {
  readonly rng: SeededRandom;
  readonly footprint: Footprint;
  readonly width: number;
  readonly height: number;
  /** The lowest row art may use: its outline sits here, and the row below stays free (as in the kit's examples). */
  readonly ground: number;
  readonly style: Style;
}

/** What a drawing chose, for the title and description. */
export interface Drawn {
  /** e.g. "crenellated, arched windows, red flag". */
  readonly variant: string;
  /** Short noun phrase, e.g. "stone watchtower". */
  readonly noun: string;
  /** One sentence for the orchestrator, at most 160 characters. */
  readonly description: string;
}

/**
 * One kind of thing the procedural artist can draw: how a request finds it, which footprints it
 * supports and on which canvas, how the simulation should treat it, and the drawing itself.
 */
export interface Archetype {
  readonly id: string;
  /** Shown to users: "Tower". */
  readonly name: string;
  /** Words that name it outright. */
  readonly keywords: readonly string[];
  /** Words for things it can stand in for ("well" for a fountain), used when nothing names an archetype. */
  readonly related: readonly string[];
  /** When a request names several archetypes, the highest rank is the main thing (a tower carries the flag, not the other way round). */
  readonly rank: number;
  readonly footprints: readonly Footprint[];
  readonly defaultFootprint: Footprint;
  canvasSize(footprint: Footprint, style: Style): CanvasSize;
  readonly category: PlaceableCategory;
  blocksMovement(footprint: Footprint): boolean;
  build(footprint: Footprint, style: Style): BuildSpec;
  readonly tags: readonly string[];
  draw(p: Painter, ctx: DrawContext): Drawn;
}

/** Whole numbers from `min` to `max`, both included. */
export function between(rng: SeededRandom, min: number, max: number): number {
  return rng.int(Math.round(min), Math.round(max) + 1);
}

export function pickOne<T>(rng: SeededRandom, items: readonly T[]): T {
  const v = rng.pick(items);
  if (v === undefined) throw new Error('pickOne needs at least one item');
  return v;
}

/** Joins words for a sentence: "a, b and c". */
export function listWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1] ?? ''}`;
}

export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
