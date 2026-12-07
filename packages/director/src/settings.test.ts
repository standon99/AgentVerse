import { describe, expect, it } from 'vitest';
import { clampSettings, DEFAULT_SETTINGS } from './settings.js';

describe('clampSettings', () => {
  it('keeps cadenceMs null as Never and leaves a missing cadence as it was', () => {
    expect(clampSettings(DEFAULT_SETTINGS, { cadenceMs: null }).cadenceMs).toBeNull();
    expect(clampSettings({ ...DEFAULT_SETTINGS, cadenceMs: null }, {}).cadenceMs).toBeNull();
    expect(clampSettings(DEFAULT_SETTINGS, {}).cadenceMs).toBe(DEFAULT_SETTINGS.cadenceMs);
    expect(clampSettings({ ...DEFAULT_SETTINGS, cadenceMs: null }, { cadenceMs: 45_000 }).cadenceMs).toBe(45_000);
  });

  it('clamps a numeric cadence and does not fit follow-ups under Never', () => {
    expect(clampSettings(DEFAULT_SETTINGS, { cadenceMs: 1 }).cadenceMs).toBe(10_000);
    const off = clampSettings(DEFAULT_SETTINGS, { cadenceMs: null, followUpGapMs: 500_000 });
    expect(off.cadenceMs).toBeNull();
    expect(off.followUpGapMs).toBe(500_000);
  });
});
