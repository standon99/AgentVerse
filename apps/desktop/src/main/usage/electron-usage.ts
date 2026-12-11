import { app } from 'electron';
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { CpuMeter, summariseProcesses } from './process-usage.js';
import { createUsageSampler, USAGE_POLL_MS, type UsageSampler } from './usage-sampler.js';
import { WindowsGpuReader, type GpuChild } from './windows-gpu.js';

/** One `typeperf` for the life of a sampling session, every 3 seconds, never a shell. */
export function spawnTypeperf(): GpuChild {
  return spawn('typeperf', ['\\GPU Engine(*)\\Utilization Percentage', '-si', '3'], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
  });
}

/** The sampler the app runs: Electron process metrics, and `typeperf` only on Windows. */
export function createElectronUsageSampler(platform: NodeJS.Platform = process.platform, claudePids: () => readonly number[] = () => []): UsageSampler {
  let pids: readonly number[] = [];
  const cpu = new CpuMeter();
  const gpu = new WindowsGpuReader({
    platform,
    spawn: spawnTypeperf,
    pids: () => pids,
    schedule: (ms, fn) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    },
  });
  return createUsageSampler({
    intervalMs: USAGE_POLL_MS,
    every: (ms, fn) => {
      const id = setInterval(fn, ms);
      return () => clearInterval(id);
    },
    read: async () => {
      const privateMemory = platform === 'darwin' ? await process.getProcessMemoryInfo().then((info) => info.private, () => undefined) : undefined;
      const mainPrivate = privateMemory !== undefined && privateMemory > 0 ? { pid: process.pid, kilobytes: privateMemory } : undefined;
      const metrics = app.getAppMetrics();
      const summary = summariseProcesses(metrics, claudePids(), mainPrivate);
      pids = summary.pids;
      return { cpuPercent: cpu.read(metrics, cpus().length, Date.now()), memoryMb: summary.memoryMb, unmeasuredClaude: summary.unmeasuredClaude };
    },
    gpu,
  });
}
