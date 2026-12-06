import { canvasFor, CANVAS_SIZES, footprintLabel, type CanvasSize, type Footprint } from '../kit/conventions.js';
import { PaletteMatcher } from '../kit/colour-match.js';
import { isPaletteIndex, MASTER_PALETTE, TRANSPARENT, type Palette } from '../kit/palette.js';
import { PixelGrid } from './pixel-grid.js';
import { ALPHA_THRESHOLD, type RgbaImage } from './rgba.js';
import { outlineCoverage } from './toolkit.js';

/**
 * `error`: the piece cannot be used as it is (wrong canvas, colours not in the palette, nothing
 * drawn). `warning`: it will look wrong in the village (cut-off outline, a solid block, floating).
 * `hint`: a convention is not followed, but the piece is fine to use.
 */
export type IssueSeverity = 'error' | 'warning' | 'hint';

export type IssueCode =
  | 'canvas_size'
  | 'off_palette'
  | 'partial_alpha'
  | 'empty'
  | 'solid_block'
  | 'touches_edge'
  | 'no_ground_contact'
  | 'no_outline'
  | 'too_small'
  | 'one_ramp';

export interface ConventionIssue {
  readonly code: IssueCode;
  readonly severity: IssueSeverity;
  /** One sentence for the user (and, verbatim, for the model on a retry). */
  readonly message: string;
}

/** Rows at the bottom of the canvas in which the piece should meet the ground. */
export const GROUND_ROWS = 4;
/** Share of the silhouette edge that must be outlined before the outline counts as present. */
export const OUTLINE_MIN_COVERAGE = 0.6;

export interface CheckOptions {
  /** When given, the canvas must be one of the kit's sizes for it (or exactly `size`'s). */
  readonly footprint?: Footprint;
  readonly size?: CanvasSize;
  readonly palette?: Palette;
}

/** Reports every departure from the kit's conventions, most serious first. An empty list means none. */
export function checkConventions(grid: PixelGrid, options: CheckOptions = {}): ConventionIssue[] {
  const issues: ConventionIssue[] = [];
  const palette = options.palette ?? MASTER_PALETTE;
  const f = options.footprint;
  if (f !== undefined) {
    const sizes = options.size !== undefined ? [options.size] : CANVAS_SIZES;
    const fits = sizes.some((s) => {
      const c = canvasFor(f, s);
      return c.width === grid.width && c.height === grid.height;
    });
    if (!fits) {
      const wanted = sizes.map((s) => `${canvasFor(f, s).width}x${canvasFor(f, s).height}`).join(' or ');
      issues.push({ code: 'canvas_size', severity: 'error', message: `The canvas is ${grid.width}x${grid.height} but a ${footprintLabel(f)} piece needs ${wanted}.` });
    }
  }

  let off = 0;
  for (const [index, count] of grid.histogram()) if (index !== TRANSPARENT && !isPaletteIndex(index, palette)) off += count;
  if (off > 0) issues.push({ code: 'off_palette', severity: 'error', message: `${off} pixel${off === 1 ? ' uses a colour' : 's use colours'} outside the palette.` });

  const opaque = grid.opaqueCount();
  const bounds = grid.bounds();
  if (opaque === 0 || bounds === null) {
    issues.push({ code: 'empty', severity: 'error', message: 'Nothing is drawn: every pixel is transparent.' });
    return issues;
  }

  const total = grid.width * grid.height;
  const colours = [...grid.histogram().keys()].filter((v) => v !== TRANSPARENT);
  const boxArea = (bounds.x1 - bounds.x0 + 1) * (bounds.y1 - bounds.y0 + 1);
  if (opaque / total >= 0.9) issues.push({ code: 'solid_block', severity: 'warning', message: `The picture fills ${Math.round((opaque / total) * 100)}% of the canvas: a piece should be a shape with transparency around it, not a block.` });
  else if (colours.length <= 2 && opaque === boxArea && opaque > 16) issues.push({ code: 'solid_block', severity: 'warning', message: 'The picture is a plain filled rectangle; give it a shape, shading and an outline.' });

  const edges: string[] = [];
  if (bounds.x0 === 0) edges.push('left');
  if (bounds.x1 === grid.width - 1) edges.push('right');
  if (bounds.y0 === 0) edges.push('top');
  if (edges.length > 0) issues.push({ code: 'touches_edge', severity: 'warning', message: `The picture touches the ${joinWords(edges)} edge of the canvas, so its outline is cut off there; leave a one-pixel transparent margin.` });

  if (bounds.y1 < grid.height - GROUND_ROWS) {
    issues.push({ code: 'no_ground_contact', severity: 'warning', message: `The picture ends ${grid.height - 1 - bounds.y1} pixels above the bottom of the canvas, so it will float; its base should reach the bottom ${GROUND_ROWS} rows.` });
  }

  const tooSmall = bounds.x1 - bounds.x0 + 1 < Math.min(8, grid.width / 4) && bounds.y1 - bounds.y0 + 1 < Math.min(8, grid.height / 4);
  if (tooSmall) issues.push({ code: 'too_small', severity: 'warning', message: `The picture is only ${bounds.x1 - bounds.x0 + 1}x${bounds.y1 - bounds.y0 + 1} pixels; it will be hard to see on its footprint.` });

  const coverage = outlineCoverage(grid);
  if (coverage < OUTLINE_MIN_COVERAGE) {
    issues.push({ code: 'no_outline', severity: 'hint', message: `Only ${Math.round(coverage * 100)}% of the silhouette has the dark outline; the kit outlines the whole shape (auto outline adds it).` });
  }
  return sortIssues(issues);
}

/**
 * Checks raw pixels before they become a grid: partial transparency and colours that are not in
 * the palette (exactly). Use it on an imported picture or a PNG saved elsewhere.
 */
export function checkRgba(image: RgbaImage, palette: Palette = MASTER_PALETTE): ConventionIssue[] {
  const issues: ConventionIssue[] = [];
  const matcher = new PaletteMatcher(palette);
  let partial = 0;
  let off = 0;
  for (let i = 0; i < image.width * image.height; i++) {
    const a = image.data[i * 4 + 3] ?? 0;
    if (a > 0 && a < 255) partial++;
    if (a < ALPHA_THRESHOLD) continue;
    const m = matcher.nearest({ r: image.data[i * 4] ?? 0, g: image.data[i * 4 + 1] ?? 0, b: image.data[i * 4 + 2] ?? 0 });
    if (m.distance > 1e-6) off++;
  }
  if (off > 0) issues.push({ code: 'off_palette', severity: 'error', message: `${off} pixel${off === 1 ? ' is' : 's are'} not exactly a palette colour.` });
  if (partial > 0) issues.push({ code: 'partial_alpha', severity: 'error', message: `${partial} pixel${partial === 1 ? ' is' : 's are'} partly transparent; the kit uses only fully opaque or fully transparent pixels.` });
  return issues;
}

const ORDER: Readonly<Record<IssueSeverity, number>> = { error: 0, warning: 1, hint: 2 };

function sortIssues(issues: ConventionIssue[]): ConventionIssue[] {
  return issues.map((issue, i) => ({ issue, i })).sort((a, b) => ORDER[a.issue.severity] - ORDER[b.issue.severity] || a.i - b.i).map((x) => x.issue);
}

function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join('');
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1] ?? ''}`;
}

/** True when no issue is an error or a warning. */
export function passesConventions(issues: readonly ConventionIssue[]): boolean {
  return issues.every((i) => i.severity === 'hint');
}

