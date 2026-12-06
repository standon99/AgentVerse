import { checkJsonSchema } from '@agent-village/director';
import type { JsonSchema } from '@agent-village/sim';
import { PaletteMatcher } from '../../kit/colour-match.js';
import { hexToRgb, TRANSPARENT } from '../../kit/palette.js';
import { indexOfChar } from '../../grid/encoding.js';
import { OUTLINE_MIN_COVERAGE } from '../../grid/check.js';
import { PixelGrid } from '../../grid/pixel-grid.js';
import { autoOutline, outlineCoverage } from '../../grid/toolkit.js';
import { MAX_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH } from '../../piece/piece.js';
import { EXTRA_CHARS, MAX_EXTRA_COLOURS } from './prompt.js';

export type RepairCode = 'row_count' | 'row_length' | 'unknown_chars' | 'extra_colours' | 'outline' | 'title' | 'description' | 'wrapped_json';

/** Something fixed in a reply without changing what it draws (or, for `row_count`/`row_length`, only cutting what fell off the canvas). */
export interface Repair {
  readonly code: RepairCode;
  readonly message: string;
}

export type ReadReply =
  | { readonly ok: true; readonly grid: PixelGrid; readonly title: string; readonly description: string; readonly repairs: readonly Repair[] }
  | { readonly ok: false; readonly problems: readonly string[] };

/** What a reply must at least look like before it can be repaired: shapes only, no sizes. */
const SHAPE: JsonSchema = {
  type: 'object',
  required: ['rows'],
  properties: {
    title: { type: 'string' },
    description: { type: 'string' },
    rows: { type: 'array', items: { type: 'string' } },
    extraColours: { type: 'array', items: { type: 'object', required: ['char', 'hex'], properties: { char: { type: 'string' }, hex: { type: 'string' } } } },
  },
};

/** Characters a model writes for "nothing here" when it forgets the dot. */
const BLANKS = new Set([' ', '_', '-', ',', '\t']);

/**
 * Reads a model's reply into a grid for the canvas, repairing what can be repaired without
 * changing the picture: rows padded or trimmed where only transparency is lost, blank-like
 * characters read as transparent, unknown characters dropped (and reported), extra colours mapped
 * to the nearest palette colour, a missing outline added, an overlong title or description
 * shortened. Every repair is reported so the user (and a retry) can see it.
 */
export function readArtReply(text: string, width: number, height: number): ReadReply {
  const repairs: Repair[] = [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // Some local servers wrap the object in prose or a code fence despite the schema.
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return { ok: false, problems: ['the reply is not JSON'] };
    try {
      value = JSON.parse(text.slice(start, end + 1));
      repairs.push({ code: 'wrapped_json', message: 'The reply had text around its JSON; the JSON was read on its own.' });
    } catch {
      return { ok: false, problems: ['the reply is not JSON'] };
    }
  }
  const shape = checkJsonSchema(value, SHAPE);
  if (shape.length > 0) return { ok: false, problems: shape.slice(0, 5) };
  const reply = value as { title?: string; description?: string; rows: string[]; extraColours?: { char: string; hex: string }[] };

  // Extra colours: digits mapped to the nearest palette colour.
  const extra = new Map<string, number>();
  const matcher = new PaletteMatcher();
  for (const e of (reply.extraColours ?? []).slice(0, MAX_EXTRA_COLOURS)) {
    const rgb = hexToRgb(e.hex);
    if (e.char.length !== 1 || !EXTRA_CHARS.includes(e.char) || rgb === undefined) continue;
    extra.set(e.char, matcher.nearest(rgb).index);
  }

  // Rows: too many or too few, too long or too short.
  let rows = reply.rows.map((r) => r.replace(/\r/g, ''));
  if (rows.length === 0) return { ok: false, problems: ['the reply has no rows'] };
  // Far too many or too few rows is not this canvas at all: rejected, not cropped.
  if (rows.length > height * 2 || rows.length < height / 2) return { ok: false, problems: [`the reply has ${rows.length} rows; the canvas has ${height}`] };
  if (rows.length !== height) {
    const before = rows.length;
    if (rows.length < height) rows = [...Array.from({ length: height - rows.length }, () => ''), ...rows];
    else {
      // Drop from the top: the ground line is at the bottom and must stay where it is.
      const cut = rows.slice(0, rows.length - height);
      rows = rows.slice(rows.length - height);
      const lost = cut.join('').replace(/[.\s]/g, '').length;
      if (lost > 0) repairs.push({ code: 'row_count', message: `The reply had ${before} rows for a ${height}-row canvas; ${before - height} rows were cut from the top, losing ${lost} pixels.` });
    }
    if (!repairs.some((r) => r.code === 'row_count')) repairs.push({ code: 'row_count', message: `The reply had ${before} rows for a ${height}-row canvas; ${before < height ? `${height - before} transparent rows were added at the top` : `${before - height} blank rows were dropped from the top`}.` });
  }
  const wrongWidth = rows.filter((r) => r.length !== width).length;
  if (wrongWidth > 0) {
    const widest = Math.max(...rows.map((r) => r.length));
    if (widest > width * 2) return { ok: false, problems: [`rows are up to ${widest} characters long; the canvas is ${width} wide`] };
    let lost = 0;
    rows = rows.map((r) => {
      if (r.length >= width) {
        lost += r.slice(width).replace(/[.\s]/g, '').length;
        return r.slice(0, width);
      }
      return r.padEnd(width, '.');
    });
    repairs.push({ code: 'row_length', message: `${wrongWidth} of ${height} rows were not ${width} characters long; they were padded with transparency or cut${lost > 0 ? `, losing ${lost} pixels on the right` : ''}.` });
  }

  // Characters.
  const px = new Uint8Array(width * height);
  let blanks = 0;
  const unknown = new Map<string, number>();
  let extraUsed = 0;
  rows.forEach((row, y) => {
    for (let x = 0; x < width; x++) {
      const ch = row[x] ?? '.';
      const v = indexOfChar(ch);
      if (v !== undefined) {
        px[y * width + x] = v;
        continue;
      }
      const e = extra.get(ch);
      if (e !== undefined) {
        px[y * width + x] = e;
        extraUsed++;
      } else if (BLANKS.has(ch)) blanks++;
      else unknown.set(ch, (unknown.get(ch) ?? 0) + 1);
      if (e === undefined) px[y * width + x] = TRANSPARENT;
    }
  });
  if (blanks > 0) repairs.push({ code: 'unknown_chars', message: `${blanks} spaces or dashes were read as transparent.` });
  if (unknown.size > 0) {
    const list = [...unknown.entries()].slice(0, 6).map(([ch, n]) => `"${ch}" (${n})`).join(', ');
    repairs.push({ code: 'unknown_chars', message: `Characters that are not palette colours were left transparent: ${list}.` });
  }
  if (extraUsed > 0) repairs.push({ code: 'extra_colours', message: `${extraUsed} pixels in ${extra.size} extra colour${extra.size === 1 ? '' : 's'} were mapped to the nearest palette colour.` });

  let grid = PixelGrid.fromIndices(width, height, px);
  if (grid.opaqueCount() > 0 && outlineCoverage(grid) < OUTLINE_MIN_COVERAGE) {
    grid = autoOutline(grid);
    repairs.push({ code: 'outline', message: 'The silhouette had little or no dark outline; the kit outline was added around it.' });
  }

  let title = (reply.title ?? '').trim();
  if (title.length > MAX_TITLE_LENGTH) {
    title = title.slice(0, MAX_TITLE_LENGTH).replace(/\s+\S*$/, '').trim() || title.slice(0, MAX_TITLE_LENGTH);
    repairs.push({ code: 'title', message: `The title was shortened to ${MAX_TITLE_LENGTH} characters.` });
  }
  let description = (reply.description ?? '').trim().replace(/\s+/g, ' ');
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    description = `${description.slice(0, MAX_DESCRIPTION_LENGTH - 1).replace(/\s+\S*$/, '')}.`;
    repairs.push({ code: 'description', message: `The description was shortened to ${MAX_DESCRIPTION_LENGTH} characters.` });
  }
  return { ok: true, grid, title, description, repairs };
}
