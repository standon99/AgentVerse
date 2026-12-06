export type DayPhase = 'night' | 'dawn' | 'day' | 'dusk';

export interface ClockConfig {
  /** Simulated milliseconds in one in-world day. */
  readonly dayLengthMs: number;
  /** In-world hour (0-24) at simulation time zero. */
  readonly startHour: number;
}

export const DEFAULT_CLOCK: ClockConfig = { dayLengthMs: 12 * 60_000, startHour: 7 };

/**
 * Simulation time and the in-world day it maps to. Time only moves through `advance`, which the
 * world calls from `step`; nothing reads a wall clock.
 */
export class SimClock {
  readonly config: ClockConfig;
  private now: number;

  constructor(config: ClockConfig = DEFAULT_CLOCK, timeMs = 0) {
    if (!(config.dayLengthMs > 0)) throw new Error('A day must last some time.');
    this.config = config;
    this.now = timeMs;
  }

  get timeMs(): number {
    return this.now;
  }

  advance(deltaMs: number): void {
    this.now += deltaMs;
  }

  /** Fractional in-world hours since the start of day 0, so hour 31 is 07:00 on day 1. */
  private totalHours(atMs: number = this.now): number {
    return this.config.startHour + (atMs / this.config.dayLengthMs) * 24;
  }

  get day(): number {
    return Math.floor(this.totalHours() / 24);
  }

  /** Hour of the in-world day, 0 to 24 exclusive. */
  get hour(): number {
    return this.totalHours() % 24;
  }

  phaseAt(atMs: number): DayPhase {
    const h = this.totalHours(atMs) % 24;
    if (h < 5 || h >= 21) return 'night';
    if (h < 7) return 'dawn';
    if (h < 19) return 'day';
    return 'dusk';
  }

  get phase(): DayPhase {
    return this.phaseAt(this.now);
  }

  get isNight(): boolean {
    return this.phase === 'night';
  }

  /** "day 2, 07:30 (dawn)" */
  describe(): string {
    const h = Math.floor(this.hour);
    const m = Math.floor((this.hour - h) * 60);
    return `day ${this.day + 1}, ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} (${this.phase})`;
  }

  /** Simulated milliseconds per in-world hour. */
  get msPerHour(): number {
    return this.config.dayLengthMs / 24;
  }
}
