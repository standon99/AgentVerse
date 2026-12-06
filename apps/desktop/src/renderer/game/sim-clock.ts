/** A correction bigger than this is taken at once rather than eased in. */
const SNAP_MS = 750;
/** Share of the remaining error corrected at each update. */
const EASE = 0.25;

/**
 * The view's estimate of simulation time. The core reports its time with every world update
 * (several a second, and a heartbeat when nothing changes); between updates the estimate runs on
 * the local clock, since simulation time advances at real-time speed. Small corrections are eased
 * in and never make time run backwards, so walking villagers never jitter.
 */
export class SimTimeEstimator {
  private offset: number | undefined;
  private last = Number.NEGATIVE_INFINITY;

  /** @param localNow the local clock (performance.now) when the update arrived. */
  sync(simTimeMs: number, localNow: number): void {
    const target = simTimeMs - localNow;
    if (this.offset === undefined || Math.abs(target - this.offset) > SNAP_MS) {
      this.offset = target;
      // A real jump (the core caught up after sleep); time may move back once.
      this.last = Number.NEGATIVE_INFINITY;
    } else {
      this.offset += (target - this.offset) * EASE;
    }
  }

  get synced(): boolean {
    return this.offset !== undefined;
  }

  now(localNow: number): number {
    const estimate = localNow + (this.offset ?? 0);
    this.last = Math.max(this.last, estimate);
    return this.last;
  }
}
