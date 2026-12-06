/** What one wheel notch multiplies the zoom by (in), or divides it by (out). */
export const NOTCH_FACTOR = 1.12;

/** How strongly a pinch's wheel delta zooms: factor = exp(-delta * this). */
const PINCH_SENSITIVITY = 0.01;
/** A single event never zooms by more than this many delta pixels, so a mouse wheel held with Ctrl is a step, not a lurch. */
const PINCH_MAX_DELTA = 25;

export function notchFactor(direction: 'in' | 'out'): number {
  return direction === 'in' ? NOTCH_FACTOR : 1 / NOTCH_FACTOR;
}

/**
 * The zoom factor of one pinch event. A trackpad pinch arrives as wheel events with ctrlKey and
 * small deltas (negative while the fingers spread); the zoom follows them in proportion.
 */
export function pinchFactor(deltaY: number): number {
  const delta = Math.max(-PINCH_MAX_DELTA, Math.min(PINCH_MAX_DELTA, deltaY));
  return Math.exp(-delta * PINCH_SENSITIVITY);
}
