import type { JsonSchema } from '@agent-village/sim';
import { canvasFor, CONVENTION_TEXT, TILE_SIZE, type CanvasSize, type Footprint } from '../../kit/conventions.js';
import { MASTER_PALETTE, rampsOf } from '../../kit/palette.js';
import { exampleOnCanvas, WORKED_EXAMPLES } from '../../kit/examples.js';
import { ALPHABET, charOf, encodeRows } from '../../grid/encoding.js';
import { MAX_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH } from '../../piece/piece.js';
import { MATERIALS, type MaterialName } from '../procedural/materials.js';

/** Digits a reply may define as extra colours; mapped to the nearest palette colour on repair. */
export const EXTRA_CHARS = '0123456789';
export const MAX_EXTRA_COLOURS = 6;

/** Worked examples sent with every request: one small prop, one tall building, one wide prop. */
export const PROMPT_EXAMPLES = ['flag_pole', 'stone_tower', 'market_cart'] as const;

const MATERIAL_GUIDE: readonly [MaterialName, string][] = [
  ['stone', 'grey stone walls; mortar lines one step darker'],
  ['brick', 'red brick'],
  ['sandstone', 'sandstone, earth and paths'],
  ['marble', 'white stone and marble'],
  ['wood', 'planks, posts and wheels'],
  ['roofRed', 'red roof tiles'],
  ['slate', 'slate roofs and dark iron'],
  ['foliage', 'leaves and bushes'],
  ['grass', 'grass and green cloth'],
  ['water', 'water'],
  ['gold', 'gold and brass'],
  ['fire', 'flames: darkest outside, lightest at the core'],
  ['glow', 'lit windows and lantern light'],
];

const CLOTH_GUIDE: readonly [string, readonly number[]][] = [
  ['red cloth', [27, 41, 20, 21]],
  ['orange cloth', [41, 20, 42, 23]],
  ['blue cloth', [8, 43, 44, 45]],
  ['pale blue cloth', [43, 44, 45, 46]],
  ['white cloth', [17, 47, 48, 49]],
];

function letters(indices: readonly number[]): string {
  return indices.map((i) => charOf(i)).join(' ');
}

/**
 * The stable part of every drawing request: what the game looks like, the conventions, the
 * palette with its letters, suggested ramps per material, the reply format and three worked
 * examples in the same encoding. Identical for every piece, so a backend that caches reads it
 * from the cache after the first piece of a session.
 */
export function buildArtSystem(): string {
  const lines: string[] = [];
  lines.push('You draw pixel-art pieces for a cosy top-down village game whose art is the LPC (Liberated Pixel Cup) style: 32-pixel tiles, a three-quarter view from above, warm muted colours, hard pixel edges and clean dark outlines.');
  lines.push('A piece is one object a player places on the map (a flag, a statue, a tower, a cart). You draw it as a grid of characters, one character per pixel.');
  lines.push('');
  lines.push('# Conventions');
  for (const c of CONVENTION_TEXT) lines.push(`- ${c}`);
  lines.push('- Draw the object only: no ground, grass, shadow on the ground or background. Everything around the object is transparent.');
  lines.push('- Prefer bold, readable shapes over fine detail; a piece is seen at 1x to 3x zoom.');
  lines.push('');
  lines.push('# Palette');
  lines.push(`"." is transparent. Every other character is one palette colour. Use only these ${ALPHABET.length - 1} letters (upper and lower case differ):`);
  for (let i = 1; i < MASTER_PALETTE.colours.length; i++) {
    const hex = MASTER_PALETTE.colours[i];
    if (typeof hex !== 'string') continue;
    lines.push(`${charOf(i)} ${hex} ${rampsOf(i).join(', ')}`);
  }
  lines.push('');
  lines.push('Ramps, dark to light (shade one material with one ramp):');
  for (const r of MASTER_PALETTE.ramps) lines.push(`- ${r.name}: ${letters(r.indices)}`);
  lines.push('');
  lines.push('Suggested steps per material, dark to light:');
  for (const [name, use] of MATERIAL_GUIDE) lines.push(`- ${use}: ${letters(MATERIALS[name])}`);
  for (const [use, indices] of CLOTH_GUIDE) lines.push(`- ${use}: ${letters(indices)}`);
  lines.push(`- outline: ${charOf(1)} around every silhouette (${charOf(3)} may outline foliage).`);
  lines.push('');
  lines.push('# Reply');
  lines.push(`Reply with one JSON object: "title" (at most ${MAX_TITLE_LENGTH} characters), "description" (one sentence of at most ${MAX_DESCRIPTION_LENGTH} characters saying what it is and what it is for in the village), "rows" (the picture: one string per row, top to bottom, every string exactly as long as the canvas is wide) and "extraColours" (normally an empty list).`);
  lines.push(`If a colour you need is truly missing from the palette, you may define up to ${MAX_EXTRA_COLOURS} extra colours as digits, e.g. {"char": "1", "hex": "#9b59b6"}, and use those digits in rows; each is replaced by the nearest palette colour, so prefer palette letters.`);
  lines.push('');
  lines.push('# Worked examples');
  lines.push('These pieces follow every convention. Study the outline, the light from the upper left and the ramp shading.');
  for (const id of PROMPT_EXAMPLES) {
    const ex = WORKED_EXAMPLES.find((e) => e.id === id);
    if (ex === undefined) continue;
    const grid = exampleOnCanvas(ex);
    lines.push('');
    lines.push(`Example: ${ex.name}. Footprint ${ex.footprint.w} by ${ex.footprint.h} tiles, canvas ${grid.width} wide and ${grid.height} tall.`);
    lines.push(...encodeRows(grid));
  }
  return lines.join('\n');
}

const SIZE_NOTES: Readonly<Record<CanvasSize, string>> = {
  flat: 'This is a flat canvas: the piece lies on the ground (a rug, a field, a pond edge) and is only a few pixels tall at its front.',
  standard: 'This is a standard canvas: for props and one-storey buildings, which rise about one tile above their footprint.',
  tall: 'This is a tall canvas: for towers, trees and big roofs, which rise two or more tiles above their footprint. Use most of the height.',
};

/** The part that changes with every piece: what to draw and the canvas. */
export function buildArtUserText(request: string, footprint: Footprint, size: CanvasSize): string {
  const c = canvasFor(footprint, size);
  const lines = [
    `Draw this piece: "${request.replace(/"/g, "'")}"`,
    '',
    `Canvas: ${c.width} pixels wide and ${c.height} pixels tall, for a footprint of ${footprint.w} by ${footprint.h} tiles (each tile ${TILE_SIZE} by ${TILE_SIZE} pixels). ${SIZE_NOTES[size]}`,
    `Ground: the footprint is the bottom ${footprint.h * TILE_SIZE} rows. Rows count from 0 at the top. The piece stands on the ground: its lowest outline pixels are on row ${c.height - 2} and the last row, ${c.height - 1}, stays transparent. The anchor is column ${c.anchor.x} of row ${c.anchor.y}, the middle of the footprint's bottom-left tile${footprint.w > 1 ? `; a piece as wide as its footprint is centred on the whole canvas (column ${c.width / 2})` : ''}.`,
    'Keep at least one transparent pixel on the left, right and top edges.',
    `Reply with the JSON object. "rows" must be exactly ${c.height} strings of exactly ${c.width} characters each.`,
  ];
  return lines.join('\n');
}

/** The reply's JSON Schema for a canvas. Backends get a portable subset; replies are checked against all of it. */
export function artReplySchema(width: number, height: number): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'description', 'rows', 'extraColours'],
    properties: {
      title: { type: 'string', minLength: 1, maxLength: MAX_TITLE_LENGTH },
      description: { type: 'string', minLength: 1, maxLength: MAX_DESCRIPTION_LENGTH },
      rows: {
        type: 'array',
        minItems: height,
        maxItems: height,
        items: { type: 'string', minLength: width, maxLength: width, pattern: `^[.A-Za-w${EXTRA_CHARS}]*$` },
      },
      extraColours: {
        type: 'array',
        maxItems: MAX_EXTRA_COLOURS,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['char', 'hex'],
          properties: { char: { type: 'string', enum: [...EXTRA_CHARS] }, hex: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' } },
        },
      },
    },
  };
}

/** Rough token counts: prose runs about 3.5 characters a token; rows of repeated letters pack less tightly, about 2.5. Not measured against a tokenizer. */
export function estimateTokens(text: string): number {
  let grid = 0;
  let prose = 0;
  for (const line of text.split('\n')) {
    if (/^[.A-Za-w0-9]{16,}$/.test(line)) grid += line.length + 1;
    else prose += line.length + 1;
  }
  return Math.ceil(prose / 3.5 + grid / 2.5);
}
