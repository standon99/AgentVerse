import type { HostUsageSample } from '@agentverse/protocol';

export const USAGE_POLL_MS = 3000;

export interface UsageRead {
  readonly cpuPercent: number | null;
  readonly memoryMb: number | null;
  readonly unmeasuredClaude?: number | undefined;
}

export interface UsageSamplerDeps {
  /** Repeating timer. The returned function cancels it. */
  readonly every: (ms: number, fn: () => void) => () => void;
  readonly intervalMs?: number;
  /** One reading of CPU and memory. The first call after `start` is discarded to prime the counter. */
  read(): UsageRead | Promise<UsageRead>;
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

  let generation = 0;
  const unavailable = { cpuPercent: null, memoryMb: null };

  const deliver = (reading: UsageRead, version: number): void => {
    if (version !== generation) return;
    listener?.({
      cpuPercent: reading.cpuPercent,
      memoryMb: reading.memoryMb,
      ...(reading.unmeasuredClaude ? { unmeasuredClaude: reading.unmeasuredClaude } : {}),
      gpuPercent: gpuKnown ? gpuPercent : null,
      gpuKnown,
    });
  };

  const emit = (): void => {
    if (!listener) return;
    const version = ++generation;
    try {
      const reading = deps.read();
      if (reading instanceof Promise) void reading.then((value) => deliver(value, version), () => deliver(unavailable, version));
      else deliver(reading, version);
    } catch {
      deliver(unavailable, version);
    }
  };

  return {
    start(next) {
      if (running) this.stop();
      running = true;
      listener = next;
      gpuKnown = false;
      gpuPercent = null;
      try {
        const prime = deps.read();
        if (prime instanceof Promise) void prime.catch(() => {});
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
      generation++;
      listener = undefined;
      cancel?.();
      cancel = undefined;
      deps.gpu.stop();
    },
  };
}
