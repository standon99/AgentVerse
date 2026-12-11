import type { HostUsageSample } from '@agentverse/protocol';

/** How many samples a line averages. At one sample every 3 seconds this is 30 seconds. */
export const USAGE_WINDOW = 10;

export const USAGE_NOT_AVAILABLE = 'not available on this system';

export interface UsageSeries {
  readonly known: boolean;
  readonly values: readonly number[];
}

export const EMPTY_SERIES: UsageSeries = { known: false, values: [] };

/** Keeps at most `limit` finite numbers. A null reading forgets earlier numbers: the source cannot say. */
export function rememberUsage(series: UsageSeries, value: number | null, limit = USAGE_WINDOW): UsageSeries {
  if (value === null || !Number.isFinite(value)) return { known: true, values: [] };
  const values = series.values.length >= limit ? series.values.slice(1) : series.values.slice();
  values.push(value);
  return { known: true, values };
}

/**
 * `CPU 3% avg, 5% now`. `unit` includes any space it needs (`%`, ` MB`, ` fps`).
 * Unknown still says it is measuring; a known empty series is not available.
 */
export function formatUsageLine(label: string, unit: string, series: UsageSeries): string {
  if (!series.known) return `${label} Measuring…`;
  const latest = series.values.at(-1);
  if (latest === undefined) return `${label} ${USAGE_NOT_AVAILABLE}`;
  const avg = series.values.reduce((sum, value) => sum + value, 0) / series.values.length;
  return `${label} ${Math.round(avg)}${unit} avg, ${Math.round(latest)}${unit} now`;
}

/** The four lines, in order. Frames are filled by the page; the host sample fills the other three. */
export interface UsageLines {
  readonly cpu: UsageSeries;
  readonly memory: UsageSeries;
  readonly unmeasuredClaude?: number;
  readonly gpu: UsageSeries;
  readonly frames: UsageSeries;
}

export function emptyUsageLines(): UsageLines {
  return { cpu: EMPTY_SERIES, memory: EMPTY_SERIES, gpu: EMPTY_SERIES, frames: EMPTY_SERIES };
}

export function withHostSample(lines: UsageLines, sample: HostUsageSample): UsageLines {
  return {
    cpu: rememberUsage(lines.cpu, sample.cpuPercent),
    memory: rememberUsage(lines.memory, sample.memoryMb),
    ...(sample.unmeasuredClaude ? { unmeasuredClaude: sample.unmeasuredClaude } : {}),
    gpu: sample.gpuKnown ? rememberUsage(lines.gpu, sample.gpuPercent) : lines.gpu,
    frames: lines.frames,
  };
}

export function withFrameSample(lines: UsageLines, fps: number): UsageLines {
  return { ...lines, frames: rememberUsage(lines.frames, fps) };
}

export function usageText(lines: UsageLines): readonly string[] {
  return [
    formatUsageLine('CPU', '%', lines.cpu),
    formatUsageLine('App process memory estimate', ' MB', lines.memory) +
      (lines.unmeasuredClaude ? ` (${lines.unmeasuredClaude} Claude Code ${lines.unmeasuredClaude === 1 ? 'program' : 'programs'} unmeasured)` : ''),
    formatUsageLine('GPU', '%', lines.gpu),
    formatUsageLine('Frames', ' fps', lines.frames),
  ];
}
