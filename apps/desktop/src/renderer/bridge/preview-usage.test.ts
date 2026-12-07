import { describe, expect, it, vi } from 'vitest';
import { PreviewUsage } from './preview-usage.js';

describe('PreviewUsage', () => {
  it('emits one not-available sample when started and never polls or spawns', () => {
    const interval = vi.spyOn(global, 'setInterval');
    const usage = new PreviewUsage();
    const samples: unknown[] = [];
    usage.subscribe((sample) => samples.push(sample));
    expect(usage.running).toBe(false);
    expect(samples).toEqual([]);
    usage.start();
    expect(samples).toEqual([{ cpuPercent: null, memoryMb: null, gpuPercent: null, gpuKnown: true }]);
    expect(interval).not.toHaveBeenCalled();
    usage.stop();
    expect(usage.running).toBe(false);
    interval.mockRestore();
  });
});
