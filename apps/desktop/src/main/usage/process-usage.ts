/** The fields of Electron's `app.getAppMetrics()` this sampler reads. */
export interface AppProcessMetric {
  readonly pid: number;
  readonly cpu: {
    /** Percent of the whole machine since the previous read: Electron has already divided by the processor count. */
    readonly percentCPUUsage: number;
    /** CPU seconds since the process started, where Electron reports it. */
    readonly cumulativeCPUUsage?: number;
  };
  readonly memory: { readonly workingSetSize: number };
}

export interface ProcessUsage {
  /** Sum of the available per-process memory figures, in megabytes. */
  readonly memoryMb: number;
  readonly pids: readonly number[];
  readonly unmeasuredClaude?: number;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Totals the app readings and identifies Claude children that lack a reading. */
export function summariseProcesses(
  metrics: readonly AppProcessMetric[],
  claudePids: readonly number[] = [],
  mainPrivate?: { readonly pid: number; readonly kilobytes: number },
): ProcessUsage {
  let kilobytes = 0;
  const pids = new Set<number>();
  const measured = new Set<number>();
  for (const metric of metrics) {
    if (pids.has(metric.pid)) continue;
    pids.add(metric.pid);
    const memory = mainPrivate?.pid === metric.pid ? mainPrivate.kilobytes : metric.memory.workingSetSize;
    if (finite(memory) && memory > 0) {
      kilobytes += memory;
      measured.add(metric.pid);
    }
  }
  const unmeasuredClaude = new Set(claudePids.filter((pid) => !measured.has(pid))).size;
  return { memoryMb: kilobytes / 1024, pids: [...pids], ...(unmeasuredClaude > 0 ? { unmeasuredClaude } : {}) };
}

/**
 * This app's share of the whole machine, 0 to 100, from one read of the process metrics to the
 * next. For each process it prefers the CPU seconds used since the previous read, divided by the
 * time that passed and by the processor count: that does not depend on how Electron scales its
 * own percentage. A process seen for the first time, or one without CPU seconds, counts with
 * Electron's `percentCPUUsage`, which is already a share of the whole machine.
 */
export class CpuMeter {
  private readonly secondsByPid = new Map<number, number>();
  private readAtMs: number | undefined;

  read(metrics: readonly AppProcessMetric[], logicalProcessors: number, nowMs: number): number {
    const elapsedSeconds = this.readAtMs === undefined ? 0 : (nowMs - this.readAtMs) / 1000;
    const measurable = elapsedSeconds > 0 && finite(logicalProcessors) && logicalProcessors > 0;
    let percent = 0;
    const seen = new Map<number, number>();
    for (const metric of metrics) {
      const seconds = metric.cpu.cumulativeCPUUsage;
      const before = this.secondsByPid.get(metric.pid);
      if (finite(seconds)) seen.set(metric.pid, seconds);
      if (measurable && finite(seconds) && before !== undefined && seconds >= before) {
        percent += ((seconds - before) / elapsedSeconds / logicalProcessors) * 100;
      } else if (finite(metric.cpu.percentCPUUsage) && metric.cpu.percentCPUUsage > 0) {
        percent += metric.cpu.percentCPUUsage;
      }
    }
    this.secondsByPid.clear();
    for (const [pid, seconds] of seen) this.secondsByPid.set(pid, seconds);
    this.readAtMs = nowMs;
    return Math.min(100, percent);
  }

  /** Forgets the previous read, so the next one starts a fresh measurement. */
  reset(): void {
    this.secondsByPid.clear();
    this.readAtMs = undefined;
  }
}
