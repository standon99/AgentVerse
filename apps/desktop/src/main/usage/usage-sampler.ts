import type { HostUsageSample } from '@agentverse/protocol';

export const USAGE_POLL_MS = 3000;

export interface UsageRead {
  readonly cpuPercent: number | null;
  readonly memoryMb: number | null;
}

export interface UsageSamplerDeps {
  /** Repeating timer. The returned function cancels it. */
  readonly every: (ms: number, fn: () => void) => () => void;
  readonly intervalMs?: number;
  /** One reading of CPU and memory. The first call after `start` is discarded to prime the counter. */
  read(): UsageRead;
  readonly gpu: {
    start(onReading: (percent: number | null) => void): void;
    stop(): void;
  };
}

/** Starts and stops host sampling. Nothing is read until `start`. */
export interface UsageSampler {
  start(listener: (sample: HostUsageSample) => void): void;
  stop(): void;
}

/**
 * Polls CPU and memory on one timer and folds in the latest GPU reading.
 * `start` primes the CPU counter (Electron's first figure is "since launch") and then samples
 * every 3 seconds. `stop` cancels the timer and stops the GPU reader. A GPU failure is latched;
 * this sampler does not ask for another process.
 */
export function createUsageSampler(deps: UsageSamplerDeps): UsageSampler {
  let listener: ((sample: HostUsageSample) => void) | undefined;
  let cancel: (() => void) | undefined;
  let running = false;
  let gpuKnown = false;
  let gpuPercent: number | null = null;

  const emit = (): void => {
    if (!listener) return;
    let reading: UsageRead;
    try {
      reading = deps.read();
    } catch {
      reading = { cpuPercent: null, memoryMb: null };
    }
    listener({
      cpuPercent: reading.cpuPercent,
      memoryMb: reading.memoryMb,
      gpuPercent: gpuKnown ? gpuPercent : null,
      gpuKnown,
    });
  };

  return {
    start(next) {
      if (running) this.stop();
      running = true;
      listener = next;
      gpuKnown = false;
      gpuPercent = null;
      try {
        deps.read();
      } catch {
        // The next tick reports nulls. Priming must not throw into the caller.
      }
      deps.gpu.start((percent) => {
        if (!running) return;
        gpuKnown = true;
        gpuPercent = percent;
      });
      cancel = deps.every(deps.intervalMs ?? USAGE_POLL_MS, emit);
    },
    stop() {
      running = false;
      listener = undefined;
      cancel?.();
      cancel = undefined;
      deps.gpu.stop();
    },
  };
}
