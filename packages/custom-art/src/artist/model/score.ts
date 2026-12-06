import { MASTER_PALETTE, OUTLINE_INDICES, TRANSPARENT } from '../../kit/palette.js';
import { checkConventions, type ConventionIssue } from '../../grid/check.js';
import type { PixelGrid } from '../../grid/pixel-grid.js';
import type { CanvasSize, Footprint } from '../../kit/conventions.js';

export interface ArtScore {
  /** Problems worth a retry, each a sentence the model is told verbatim. */
  readonly bad: readonly ConventionIssue[];
  /** Everything the convention check found, hints included, for the UI. */
  readonly issues: readonly ConventionIssue[];
}

/**
 * Cheap checks that catch the ways a model's picture goes wrong: nothing drawn, a solid block, one
 * flat material, art cut off at the canvas edge, floating above the ground, a speck. They cannot
 * judge beauty; they catch what a user would call broken.
 */
export function scoreArt(grid: PixelGrid, footprint: Footprint, size: CanvasSize): ArtScore {
  const issues = [...checkConventions(grid, { footprint, size })];
  const ramp = singleRamp(grid);
  if (grid.opaqueCount() > 0 && ramp.single) {
    // One material can be right (a stone obelisk); one material in two or three flat colours is not.
    issues.push({ code: 'one_ramp', severity: ramp.colours < 4 ? 'warning' : 'hint', message: 'The picture uses the shades of only one material; give each part (walls, roof, wood, cloth) its own ramp, with three or more steps of light and shade.' });
  }
  const bad = issues.filter((i) => i.severity !== 'hint');
  return { bad, issues };
}

/** True when every colour besides the outline fits in a single ramp. */
function singleRamp(grid: PixelGrid): { single: boolean; colours: number } {
  const used = [...grid.histogram().keys()].filter((v) => v !== TRANSPARENT && !OUTLINE_INDICES.has(v));
  if (used.length <= 1) return { single: true, colours: used.length };
  return { single: MASTER_PALETTE.ramps.some((r) => r.name !== 'outline' && used.every((v) => r.indices.includes(v))), colours: used.length };
}
