import { describe, expect, it } from 'vitest';
import { CpuMeter, summariseProcesses, type AppProcessMetric } from './process-usage.js';

function metric(pid: number, percent: number, workingSetKb: number, seconds?: number): AppProcessMetric {
  return { pid, cpu: { percentCPUUsage: percent, ...(seconds === undefined ? {} : { cumulativeCPUUsage: seconds }) }, memory: { workingSetSize: workingSetKb } };
}

describe('summariseProcesses', () => {
  it('adds working sets in MB and lists the process ids', () => {
    const usage = summariseProcesses([metric(4, 2, 512 * 1024), metric(8, 1, 256 * 1024)]);
    expect(usage.memoryMb).toBeCloseTo(768);
    expect(usage.pids).toEqual([4, 8]);
  });

  it('counts measured Claude children once and identifies the ones without memory readings', () => {
    const metrics = [metric(4, 0, 200 * 1024), metric(8, 0, 150 * 1024), metric(8, 0, 150 * 1024)];
    expect(summariseProcesses(metrics, [8, 9], { pid: 4, kilobytes: 100 * 1024 })).toEqual({
      memoryMb: 250, pids: [4, 8], unmeasuredClaude: 1,
    });
  });

  it('ignores non-finite and negative working sets', () => {
    expect(summariseProcesses([metric(1, 0, -1), metric(2, 0, Number.NaN), metric(3, 0, 1024)]).memoryMb).toBe(1);
  });
});

describe('CpuMeter', () => {
  it('uses the summed percentage as it is on the first read: it is already a share of the machine', () => {
    const meter = new CpuMeter();
    expect(meter.read([metric(4, 1.5, 0, 10), metric(8, 1, 0, 3)], 10, 1000)).toBeCloseTo(2.5);
  });

  it('measures later reads from CPU seconds over the time passed and the processor count', () => {
    const meter = new CpuMeter();
    meter.read([metric(4, 1.5, 0, 10), metric(8, 1, 0, 3)], 10, 1000);
    // In 3 seconds: 0.6 s and 0.3 s of CPU on 10 processors is 3 percent of the machine,
    // whatever the percentage field says.
    expect(meter.read([metric(4, 99, 0, 10.6), metric(8, 99, 0, 3.3)], 10, 4000)).toBeCloseTo(3);
  });

  it('counts a process without CPU seconds, or one seen for the first time, by its percentage', () => {
    const meter = new CpuMeter();
    meter.read([metric(4, 1, 0, 10)], 8, 0);
    expect(meter.read([metric(4, 50, 0, 10.24), metric(9, 2, 0, 7), metric(11, 0.5, 0)], 8, 3000)).toBeCloseTo(1 + 2 + 0.5);
  });

  it('falls back to the percentage when the processor count is unknown or a counter went backwards', () => {
    const meter = new CpuMeter();
    meter.read([metric(4, 1, 0, 10)], 0, 0);
    expect(meter.read([metric(4, 4, 0, 11)], 0, 3000)).toBe(4);
    expect(meter.read([metric(4, 2, 0, 5)], 8, 6000)).toBe(2);
  });

  it('never reports more than the whole machine, and starts afresh after a reset', () => {
    const meter = new CpuMeter();
    meter.read([metric(4, 0, 0, 0)], 1, 0);
    expect(meter.read([metric(4, 0, 0, 30)], 1, 3000)).toBe(100);
    meter.reset();
    expect(meter.read([metric(4, 7, 0, 40)], 1, 6000)).toBe(7);
  });
});
