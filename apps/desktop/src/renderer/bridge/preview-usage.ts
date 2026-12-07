import type { HostUsageSample } from '@agentverse/protocol';

const UNAVAILABLE: HostUsageSample = { cpuPercent: null, memoryMb: null, gpuPercent: null, gpuKnown: true };

/**
 * The browser preview cannot see process metrics and does not start a timer or a child process.
 * CPU, memory and GPU are "not available". Frames are measured in the page.
 */
export class PreviewUsage {
  private readonly listeners = new Set<(sample: HostUsageSample) => void>();
  private started = false;

  get running(): boolean {
    return this.started;
  }

  subscribe(listener: (sample: HostUsageSample) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    this.started = true;
    for (const listener of this.listeners) listener(UNAVAILABLE);
  }

  stop(): void {
    this.started = false;
  }
}
