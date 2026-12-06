import { MAX_INDEX } from '../kit/palette.js';
import { PixelGrid } from './pixel-grid.js';

/**
 * One character per pixel: `.` is transparent, `A`-`Z` are palette indices 1-26 and `a`-`w` are
 * 27-49. Rows are strings, top to bottom.
 *
 * Why this encoding, for storage and for language models alike:
 * - A row is a string whose length is the canvas width, so a picture reads as a picture (in a
 *   file, in a diff, and to a model, which keeps vertical alignment far better in fixed-width rows
 *   than in arrays of numbers) and a wrong length is caught per row.
 * - Letters and `.` need no JSON escaping and never contain separators, so a reply cannot be
 *   misparsed by a stray comma or space, and a 32x64 piece is about 2 KB instead of about 5 KB as
 *   number arrays.
 * - Run-length encoding would be shorter still, but models miscount runs; full rows trade tokens
 *   for pictures that come back the shape they were meant to be.
 * - Digits `0`-`9` are deliberately left free: a model may define them as extra colours, which
 *   are mapped to the nearest palette colour on repair.
 */
export const ALPHABET = '.ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvw';

if (ALPHABET.length !== MAX_INDEX + 1) throw new Error(`the encoding alphabet has ${ALPHABET.length} characters for ${MAX_INDEX + 1} palette entries`);

const CODE = new Map<string, number>([...ALPHABET].map((ch, i) => [ch, i]));

export function charOf(index: number): string {
  return ALPHABET[index] ?? '?';
}

/** The palette index of an encoding character, or undefined for anything else. */
export function indexOfChar(ch: string): number | undefined {
  return CODE.get(ch);
}

export function encodeRows(grid: PixelGrid): string[] {
  return grid.rows().map((row) => row.map((v) => charOf(v)).join(''));
}

/** Strict decoding: every row the same length, every character in the alphabet. */
export function decodeRows(rows: readonly string[]): { ok: true; grid: PixelGrid } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const width = rows[0]?.length ?? 0;
  if (rows.length === 0 || width === 0) return { ok: false, problems: ['there are no rows'] };
  const flat: number[] = [];
  rows.forEach((row, y) => {
    if (typeof row !== 'string') {
      problems.push(`row ${y} is not a string`);
      return;
    }
    if (row.length !== width) problems.push(`row ${y} has ${row.length} characters, expected ${width}`);
    for (let x = 0; x < width; x++) {
      const ch = row[x] ?? '.';
      const v = CODE.get(ch);
      if (v === undefined) {
        if (problems.length < 20) problems.push(`row ${y}, column ${x}: "${ch}" is not a palette character`);
        flat.push(0);
      } else flat.push(v);
    }
  });
  if (problems.length > 0) return { ok: false, problems };
  try {
    return { ok: true, grid: PixelGrid.fromIndices(width, rows.length, flat) };
  } catch (error) {
    return { ok: false, problems: [error instanceof Error ? error.message : String(error)] };
  }
}
