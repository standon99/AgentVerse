import { describe, expect, it } from 'vitest';
import { emptyUsageLines, formatUsageLine, rememberUsage, usageText, withFrameSample, withHostSample, EMPTY_SERIES } from './usage-format.js';

describe('formatUsageLine', () => {
  it('shows the average of the window beside the latest value', () => {
    const cpu = rememberUsage(EMPTY_SERIES, 1);
    const filled = [1, 2, 3, 4, 5, 6, 7, 8, 4, 5].reduce((series, value) => rememberUsage(series, value), EMPTY_SERIES);
    expect(formatUsageLine('CPU', '%', filled)).toBe('CPU 5% avg, 5% now');
    expect(formatUsageLine('Memory', ' MB', rememberUsage(rememberUsage(EMPTY_SERIES, 120), 118))).toBe('Memory 119 MB avg, 118 MB now');
    expect(formatUsageLine('Frames', ' fps', rememberUsage(EMPTY_SERIES, 60))).toBe('Frames 60 fps avg, 60 fps now');
    expect(cpu.values).toEqual([1]);
  });

  it('keeps the last 10 samples', () => {
    let series = EMPTY_SERIES;
    for (let value = 1; value <= 12; value++) series = rememberUsage(series, value);
    expect(series.values).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('says measuring until a reading exists, and not available when the host cannot say', () => {
    expect(formatUsageLine('CPU', '%', EMPTY_SERIES)).toBe('CPU Measuring…');
    expect(formatUsageLine('GPU', '%', rememberUsage(EMPTY_SERIES, null))).toBe('GPU not available on this system');
  });
});

describe('usageText', () => {
  it('mixes host readings with frame samples and leaves GPU measuring until it is known', () => {
    let lines = withHostSample(emptyUsageLines(), { cpuPercent: 5, memoryMb: 80, gpuPercent: null, gpuKnown: false });
    lines = withFrameSample(lines, 59);
    expect(usageText(lines)).toEqual([
      'CPU 5% avg, 5% now',
      'App process memory estimate 80 MB avg, 80 MB now',
      'GPU Measuring…',
      'Frames 59 fps avg, 59 fps now',
    ]);
    lines = withHostSample(lines, { cpuPercent: null, memoryMb: null, gpuPercent: null, gpuKnown: true });
    expect(usageText(lines)[0]).toBe('CPU not available on this system');
    expect(usageText(lines)[2]).toBe('GPU not available on this system');
  });
});


it('names the Claude Code programs missing from the memory estimate', () => {
  const sample = { cpuPercent: 0, memoryMb: 100, gpuPercent: null, gpuKnown: true, unmeasuredClaude: 2 };
  const missing = withHostSample(emptyUsageLines(), sample);
  expect(usageText(missing)[1]).toBe('App process memory estimate 100 MB avg, 100 MB now (2 Claude Code programs unmeasured)');
  expect(usageText(withHostSample(missing, { ...sample, unmeasuredClaude: 0 }))[1]).not.toContain('unmeasured');
});
