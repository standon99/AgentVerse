/** The fields of Electron's `app.getAppMetrics()` this sampler reads. */
export interface AppProcessMetric {
  readonly pid: number;
  readonly cpu: { readonly percentCPUUsage: number };
  readonly memory: { readonly workingSetSize: number };
}

export interface ProcessUsage {
  /** This app's share of the whole machine, 0–100, or null when the processor count is unknown. */
  readonly cpuPercent: number | null;
  /** Sum of the processes' working sets, in megabytes. */
  readonly memoryMb: number;
  readonly pids: readonly number[];
}

/**
 * CPU is the sum of each process's `percentCPUUsage` (percent of one core since the previous
 * read) divided by the logical processor count. Memory's working set is reported in kilobytes.
 */
export function summariseProcesses(metrics: readonly AppProcessMetric[], logicalProcessors: number): ProcessUsage {
  let cpu = 0;
  let kilobytes = 0;
  const pids: number[] = [];
  for (const metric of metrics) {
    pids.push(metric.pid);
    const share = metric.cpu.percentCPUUsage;
    if (typeof share === 'number' && Number.isFinite(share) && share > 0) cpu += share;
    const workingSet = metric.memory.workingSetSize;
    if (typeof workingSet === 'number' && Number.isFinite(workingSet) && workingSet > 0) kilobytes += workingSet;
  }
  const processors = typeof logicalProcessors === 'number' && Number.isFinite(logicalProcessors) ? logicalProcessors : 0;
  return {
    cpuPercent: processors > 0 ? cpu / processors : null,
    memoryMb: kilobytes / 1024,
    pids,
  };
}
