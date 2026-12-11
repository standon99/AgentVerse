import type { HostUsageSample } from '@agentverse/protocol';
import { describe, expect, it } from 'vitest';
import { createUsageSampler } from './usage-sampler.js';

describe('createUsageSampler', () => {
  it('reads nothing until start, then on the interval, and stops the timer and the GPU reader', () => {
    const reads: number[] = [];
    let gpuStarts = 0;
    let gpuStops = 0;
    let gpuCallback: ((percent: number | null) => void) | undefined;
    const timers: (() => void)[] = [];
    const cancelled: number[] = [];
    const sampler = createUsageSampler({
      every: (_ms, fn) => {
        timers.push(fn);
        const index = timers.length - 1;
        return () => cancelled.push(index);
      },
      read: () => {
        reads.push(reads.length);
        return { cpuPercent: 5, memoryMb: 120 };
      },
      gpu: {
        start: (onReading) => {
          gpuStarts += 1;
          gpuCallback = onReading;
        },
        stop: () => {
          gpuStops += 1;
        },
      },
    });

    expect(reads).toHaveLength(0);
    expect(gpuStarts).toBe(0);
    expect(timers).toHaveLength(0);

    const samples: { cpu: number | null; gpuKnown: boolean; gpu: number | null }[] = [];
    sampler.start((sample) => samples.push({ cpu: sample.cpuPercent, gpuKnown: sample.gpuKnown, gpu: sample.gpuPercent }));
    // The opening read only primes the counter. No sample is published yet.
    expect(reads).toHaveLength(1);
    expect(samples).toHaveLength(0);
    expect(gpuStarts).toBe(1);
    expect(timers).toHaveLength(1);

    timers[0]!();
    expect(samples).toEqual([{ cpu: 5, gpuKnown: false, gpu: null }]);
    gpuCallback?.(12);
    timers[0]!();
    expect(samples[1]).toEqual({ cpu: 5, gpuKnown: true, gpu: 12 });

    sampler.stop();
    expect(gpuStops).toBeGreaterThan(0);
    expect(cancelled).toEqual([0]);
    const readsAfterStop = reads.length;
    timers[0]!();
    gpuCallback?.(99);
    expect(reads).toHaveLength(readsAfterStop);
    expect(samples).toHaveLength(2);
    expect(gpuStarts).toBe(1);
  });
});


it('drops an in-flight reading when sampling stops', async () => {
  let tick: (() => void) | undefined;
  let finish: ((reading: { cpuPercent: number; memoryMb: number }) => void) | undefined;
  const pending = new Promise<{ cpuPercent: number; memoryMb: number }>((resolve) => {
    finish = resolve;
  });
  const samples: HostUsageSample[] = [];
  const sampler = createUsageSampler({
    every: (_ms, emit) => {
      tick = emit;
      return () => {};
    },
    read: () => pending,
    gpu: { start: () => {}, stop: () => {} },
  });
  sampler.start((sample) => samples.push(sample));
  tick?.();
  sampler.stop();
  finish?.({ cpuPercent: 1, memoryMb: 10 });
  await pending;
  expect(samples).toEqual([]);
});
