export interface DirectorSettings {
  /**
   * How often the director may look at the world on its own, in real milliseconds.
   * Null means off: no timer, no model call, no assignments and no cost.
   */
  readonly cadenceMs: number | null;
  /**
   * The shortest gap between calls set off by progress on a standing instruction (a villager the
   * director sent finished or failed). Lets multi-step goals move on without waiting a full
   * cadence, while a burst of finished tasks still becomes one call.
   */
  readonly followUpGapMs: number;
  readonly maxCallsPerHour: number;
  /** All tokens, cached or not, per UTC day. */
  readonly dailyTokenBudget: number;
}

export const DEFAULT_SETTINGS: DirectorSettings = {
  cadenceMs: 60_000,
  followUpGapMs: 10_000,
  maxCallsPerHour: 90,
  dailyTokenBudget: 1_000_000,
};

/** Inclusive bounds. A cadence under 10 s would mostly re-plan work still in progress. */
export const SETTING_BOUNDS: { readonly [K in keyof DirectorSettings]: readonly [number, number] } = {
  cadenceMs: [10_000, 3_600_000],
  followUpGapMs: [2_000, 600_000],
  maxCallsPerHour: [1, 600],
  dailyTokenBudget: [1_000, 100_000_000],
};

const NUMERIC_SETTINGS = ['followUpGapMs', 'maxCallsPerHour', 'dailyTokenBudget'] as const;

/**
 * Merges a change into settings, clamping every number into its bounds.
 * `cadenceMs: null` is kept as off; a missing cadence leaves the previous one, so an old document
 * that only has a number loads as that number.
 */
export function clampSettings(base: DirectorSettings, change: Partial<DirectorSettings>): DirectorSettings {
  const out: { -readonly [K in keyof DirectorSettings]: DirectorSettings[K] } = { ...base, cadenceMs: clampCadence(base.cadenceMs, change.cadenceMs) };
  for (const key of NUMERIC_SETTINGS) {
    const v = change[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const [lo, hi] = SETTING_BOUNDS[key];
    out[key] = Math.round(Math.min(hi, Math.max(lo, v)));
  }
  // A follow-up may come sooner than the cadence, never later. Off has no cadence to fit under.
  if (out.cadenceMs !== null) out.followUpGapMs = Math.min(out.followUpGapMs, out.cadenceMs);
  return out;
}

function clampCadence(current: number | null, next: number | null | undefined): number | null {
  if (next === undefined) return current;
  if (next === null) return null;
  if (typeof next !== 'number' || !Number.isFinite(next)) return current;
  const [lo, hi] = SETTING_BOUNDS.cadenceMs;
  return Math.round(Math.min(hi, Math.max(lo, next)));
}
