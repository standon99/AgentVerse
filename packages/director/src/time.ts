/** Wall-clock time in milliseconds since the epoch. Injected so tests control time. */
export interface Clock {
  now(): number;
}

/** Cancels a scheduled callback. Calling it twice, or after the callback ran, does nothing. */
export type Cancel = () => void;

/** Runs a callback later. Injected so tests never wait on real timers. */
export interface Scheduler {
  schedule(delayMs: number, callback: () => void): Cancel;
}

export const systemClock: Clock = { now: () => Date.now() };

export const timerScheduler: Scheduler = {
  schedule(delayMs, callback) {
    const handle = setTimeout(callback, Math.max(0, delayMs));
    return () => clearTimeout(handle);
  },
};

/**
 * A clock and scheduler that only move when told to. `advance` runs due callbacks in time order,
 * each at its own scheduled time, so code that reschedules from inside a callback behaves as it
 * would with real timers.
 */
export class ManualTime implements Clock, Scheduler {
  private current: number;
  private readonly queue: { at: number; seq: number; callback: () => void; cancelled: boolean }[] = [];
  private seq = 0;

  constructor(startMs = 0) {
    this.current = startMs;
  }

  now(): number {
    return this.current;
  }

  schedule(delayMs: number, callback: () => void): Cancel {
    const entry = { at: this.current + Math.max(0, delayMs), seq: this.seq++, callback, cancelled: false };
    this.queue.push(entry);
    return () => {
      entry.cancelled = true;
    };
  }

  /** Moves time forward, running every callback that falls due on the way. */
  advance(ms: number): void {
    const end = this.current + ms;
    for (let ran = 0; ; ran++) {
      // Code that keeps rescheduling itself for "now" would otherwise hang the test run.
      if (ran > 100_000) throw new Error('ManualTime: callbacks keep rescheduling themselves without time passing.');
      const next = this.nextDue(end);
      if (next === undefined) break;
      this.queue.splice(this.queue.indexOf(next), 1);
      this.current = next.at;
      next.callback();
    }
    this.current = end;
  }

  /** Scheduled callbacks still waiting, for assertions. */
  get pending(): number {
    return this.queue.filter((e) => !e.cancelled).length;
  }

  private nextDue(end: number): (typeof this.queue)[number] | undefined {
    for (let i = this.queue.length - 1; i >= 0; i--) if (this.queue[i]?.cancelled === true) this.queue.splice(i, 1);
    let best: (typeof this.queue)[number] | undefined;
    for (const e of this.queue) if (e.at <= end && (best === undefined || e.at < best.at || (e.at === best.at && e.seq < best.seq))) best = e;
    return best;
  }
}
