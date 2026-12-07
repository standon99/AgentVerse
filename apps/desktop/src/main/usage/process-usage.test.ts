import { describe, expect, it } from 'vitest';
import { summariseProcesses, type AppProcessMetric } from './process-usage.js';

function metric(pid: number, cpu: number, workingSetKb: number): AppProcessMetric {
  return { pid, cpu: { percentCPUUsage: cpu }, memory: { workingSetSize: workingSetKb } };
}

describe('summariseProcesses', () => {
  it('divides the summed core-percent by the logical processors and adds working sets in MB', () => {
    const usage = summariseProcesses([metric(4, 20, 512 * 1024), metric(8, 10, 256 * 1024)], 8);
    expect(usage.cpuPercent).toBeCloseTo(3.75);
    expect(usage.memoryMb).toBeCloseTo(768);
    expect(usage.pids).toEqual([4, 8]);
  });

  it('ignores non-finite numbers and reports CPU as unavailable without a processor count', () => {
    const usage = summariseProcesses([metric(1, Number.NaN, -1), metric(2, 50, 1024)], 0);
    expect(usage.cpuPercent).toBeNull();
    expect(usage.memoryMb).toBe(1);
  });
});
