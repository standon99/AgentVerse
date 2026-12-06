export interface DirectorSettings {
  /** How often the director may look at the world on its own, in real milliseconds. */
  readonly cadenceMs: number;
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

/** Merges a change into settings, clamping every value into its bounds. */
export function clampSettings(base: DirectorSettings, change: Partial<DirectorSettings>): DirectorSettings {
  const out: Record<keyof DirectorSettings, number> = { ...base };
  for (const key of Object.keys(SETTING_BOUNDS) as (keyof DirectorSettings)[]) {
    const v = change[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    const [lo, hi] = SETTING_BOUNDS[key];
    out[key] = Math.round(Math.min(hi, Math.max(lo, v)));
  }
  // A follow-up may come sooner than the cadence, never later.
  out.followUpGapMs = Math.min(out.followUpGapMs, out.cadenceMs);
  return out;
}
