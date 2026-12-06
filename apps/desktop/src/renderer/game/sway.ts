/** Maximum shift at the top of a tree, in art pixels. */
export function swayReach(weather: string): number {
  switch (weather) {
    case 'fog': return 0;
    case 'rain': return 2;
    case 'storm': return 3;
    default: return 1;
  }
}

/** Offsets the sway cycle by tile so neighbours lean at different times. */
export function swayPhase(tileX: number, tileY: number): number {
  const hash = Math.imul(tileX, 73856093) ^ Math.imul(tileY, 19349663);
  return (Math.imul(hash ^ (hash >>> 16), 0x45d9f3b) >>> 0) / 0x100000000;
}

/** Samples the sway cycle in whole art pixels. */
export function swayShift(reach: number, timeMs: number, phase: number): number {
  return Math.round(reach * Math.sin(2 * Math.PI * (timeMs / 3200 + phase)));
}

/** Converts the shift at the top into a skew about the base. */
export function swaySkew(shift: number, heightPx: number): number {
  return Math.atan2(shift, heightPx);
}
