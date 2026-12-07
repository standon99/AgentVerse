import { classifyTypeperfLine, gpuPercent } from './typeperf.js';

/** The slice of a child process the reader needs. Tests pass a fake; Windows passes `typeperf`. */
export interface GpuChild {
  readonly stdout: { on(event: 'data', listener: (chunk: Buffer | string) => void): void } | null;
  readonly stderr: { on(event: 'data', listener: (chunk: Buffer | string) => void): void } | null;
  kill(): void;
  on(event: 'error', listener: (error: Error) => void): void;
  on(event: 'exit', listener: () => void): void;
}

export interface WindowsGpuOptions {
  readonly platform: NodeJS.Platform;
  /** Starts the one long-lived `typeperf`. Not called on macOS or Linux. */
  readonly spawn: () => GpuChild;
  /** Process ids of this app, read when a sample arrives. */
  readonly pids: () => readonly number[];
  /** One-shot timer, so a silent or hung process is given up on once. */
  readonly schedule: (ms: number, fn: () => void) => () => void;
  /** How long to wait for a usable header before giving up. */
  readonly deadlineMs?: number;
}

const GIVE_UP_MS = 8000;
const MAX_BUFFER = 64_000;

/**
 * Reads this app's GPU use from one `typeperf` process sampling every 3 seconds.
 * A missing tool, a useless line (including translated counter names) or an exit fails once
 * and does not start another process until `stop` then `start` (the user opened the row again).
 * macOS and Linux report "not available" and spawn nothing.
 */
export class WindowsGpuReader {
  private child: GpuChild | undefined;
  private failed = false;
  private stopped = true;
  private header: readonly (number | null)[] | undefined;
  private buffer = '';
  private cancelDeadline: (() => void) | undefined;
  private onReading: ((percent: number | null) => void) | undefined;

  constructor(private readonly options: WindowsGpuOptions) {}

  get running(): boolean {
    return this.child !== undefined;
  }

  start(onReading: (percent: number | null) => void): void {
    this.onReading = onReading;
    if (this.child || this.failed) return;
    this.stopped = false;
    if (this.options.platform !== 'win32') {
      this.report(null);
      return;
    }
    let child: GpuChild;
    try {
      child = this.options.spawn();
    } catch {
      this.fail();
      return;
    }
    this.child = child;
    child.on('error', () => this.fail());
    child.on('exit', () => {
      if (!this.stopped) this.fail();
    });
    child.stdout?.on('data', (chunk) => this.onData(chunk));
    // Drain stderr so a chatty failure cannot fill the pipe and stall the process.
    child.stderr?.on('data', () => undefined);
    this.cancelDeadline = this.options.schedule(this.options.deadlineMs ?? GIVE_UP_MS, () => {
      if (this.header === undefined) this.fail();
    });
  }

  /** Kills the child, if any, and allows a later `start` to try once more. */
  stop(): void {
    this.stopped = true;
    this.failed = false;
    this.header = undefined;
    this.buffer = '';
    this.cancelDeadline?.();
    this.cancelDeadline = undefined;
    this.killChild();
  }

  private report(percent: number | null): void {
    if (this.stopped) return;
    this.onReading?.(percent);
  }

  private fail(): void {
    if (this.failed || this.stopped) return;
    this.failed = true;
    this.report(null);
    this.cancelDeadline?.();
    this.cancelDeadline = undefined;
    this.killChild();
  }

  private killChild(): void {
    const child = this.child;
    this.child = undefined;
    if (!child) return;
    try {
      child.kill();
    } catch {
      // Already gone.
    }
  }

  private onData(chunk: Buffer | string): void {
    if (this.failed || this.stopped) return;
    this.buffer += typeof chunk === 'string' ? chunk : chunk.toString('latin1');
    if (this.buffer.length > MAX_BUFFER) {
      this.fail();
      return;
    }
    let newline = this.buffer.indexOf('\n');
    while (newline !== -1) {
      const line = this.buffer.slice(0, newline).replace(/\r$/, '');
      this.buffer = this.buffer.slice(newline + 1);
      this.onLine(line);
      if (this.failed || this.stopped) return;
      newline = this.buffer.indexOf('\n');
    }
  }

  private onLine(line: string): void {
    const parsed = classifyTypeperfLine(line);
    if (parsed.kind === 'blank') return;
    if (parsed.kind === 'useless') {
      this.fail();
      return;
    }
    if (parsed.kind === 'header') {
      if (!parsed.usable) {
        this.fail();
        return;
      }
      this.header = parsed.pids;
      this.cancelDeadline?.();
      this.cancelDeadline = undefined;
      return;
    }
    if (this.header === undefined) {
      this.fail();
      return;
    }
    this.report(gpuPercent(this.header, parsed.values, new Set(this.options.pids())));
  }
}
