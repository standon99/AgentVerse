import { describe, expect, it } from 'vitest';
import { classifyTypeperfLine, gpuPercent } from './typeperf.js';

const HEADER = [
  '"(PDH-CSV 4.0)"',
  '"\\\\HOST\\GPU Engine(pid_10_luid_0x1_phys_0_eng_0_engtype_3D)\\Utilization Percentage"',
  '"\\\\HOST\\GPU Engine(pid_20_luid_0x1_phys_0_eng_1_engtype_Copy)\\Utilization Percentage"',
  '"\\\\HOST\\GPU Engine(pid_99_luid_0x1_phys_0_eng_0_engtype_3D)\\Utilization Percentage"',
].join(',');

describe('classifyTypeperfLine', () => {
  it('reads process ids from a GPU Engine header and numbers from a sample', () => {
    expect(classifyTypeperfLine(HEADER)).toEqual({ kind: 'header', pids: [10, 20, 99], usable: true });
    expect(classifyTypeperfLine('"12/07/2026 17:00:03.456","40.5","70","5"')).toEqual({ kind: 'sample', values: [40.5, 70, 5] });
    expect(classifyTypeperfLine('   ')).toEqual({ kind: 'blank' });
  });

  it('treats an error line or a header with no process ids as nothing useful', () => {
    expect(classifyTypeperfLine('Error: No valid counters.')).toEqual({ kind: 'useless' });
    expect(classifyTypeperfLine('"(PDH-CSV 4.0)","\\\\HOST\\Processor(_Total)\\% Processor Time"').kind).toBe('header');
    expect(classifyTypeperfLine('"(PDH-CSV 4.0)","\\\\HOST\\Processor(_Total)\\% Processor Time"')).toMatchObject({ usable: false });
  });
});

describe('gpuPercent', () => {
  it('sums this app\'s engines and caps the total at 100', () => {
    expect(gpuPercent([10, 20, 99], [40.5, 70, 5], new Set([10, 20]))).toBe(100);
    expect(gpuPercent([10, 99], [4, 80], new Set([10, 20]))).toBe(4);
    expect(gpuPercent([99], [80], new Set([10]))).toBe(0);
  });
});
