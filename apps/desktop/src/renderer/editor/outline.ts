import type { GhostState } from './ghost.js';

/**
 * Which outline a placement preview gets. A refusal is red. Anything that may still be placed,
 * including a recommendation that only advises, is green.
 */
export function outlineTone(state: GhostState): 'green' | 'red' {
  return state === 'refused' ? 'red' : 'green';
}

const OUTLINE_SCREEN_PX = 4;

/**
 * How thick the outline is in world pixels so that it is 4 screen pixels at `zoom`: thin enough
 * to leave the picture clear, thick enough to read as green or red at a glance.
 * The world is drawn at `zoom` screen pixels per world pixel.
 */
export function outlineWorldWidth(zoom: number): number {
  return OUTLINE_SCREEN_PX / (zoom > 0 && Number.isFinite(zoom) ? zoom : 1);
}
