export type DayPhase = 'night' | 'dawn' | 'day' | 'dusk';

const PHASE_MIDPOINT: Readonly<Record<DayPhase, number>> = { dawn: 6, day: 13, dusk: 20, night: 1 };

export function isDayPhase(value: unknown): value is DayPhase {
  return typeof value === 'string' && Object.hasOwn(PHASE_MIDPOINT, value);
}

export interface ClockState {
  /** Day-cycle position when it differs from elapsed simulation time. */
  readonly dayTimeMs?: number;
  readonly heldPhase?: DayPhase;
}

export interface ClockConfig {
  /** Simulated milliseconds in one in-world day. */
  readonly dayLengthMs: number;
  /** In-world hour (0-24) at simulation time zero. */
  readonly startHour: number;
}

export const DEFAULT_CLOCK: ClockConfig = { dayLengthMs: 12 * 60_000, startHour: 7 };

/**
 * Elapsed simulation time always advances. The in-world day has its own position so it
 * can pause at a phase midpoint and resume from there.
 */
export class SimClock {
  readonly config: ClockConfig;
  private now: number;
  private dayTimeMs: number;
  private held: DayPhase | undefined;

  constructor(config: ClockConfig = DEFAULT_CLOCK, timeMs = 0, state: ClockState = {}) {
    if (!(config.dayLengthMs > 0)) throw new Error('A day must last some time.');
    this.config = config;
    this.now = timeMs;
    this.dayTimeMs = state.dayTimeMs ?? timeMs;
    if (isDayPhase(state.heldPhase)) this.holdPhase(state.heldPhase);
  }

  get timeMs(): number {
    return this.now;
  }

  advance(deltaMs: number): void {
    this.now += deltaMs;
    if (this.held === undefined) this.dayTimeMs += deltaMs;
  }

  get heldPhase(): DayPhase | undefined {
    return this.held;
  }

  holdPhase(phase: DayPhase): void {
    this.dayTimeMs = (this.day * 24 + PHASE_MIDPOINT[phase] - this.config.startHour) * this.msPerHour;
    this.held = phase;
  }

  releasePhase(): void {
    this.held = undefined;
  }

  get state(): ClockState {
    return {
      ...(this.dayTimeMs === this.now ? {} : { dayTimeMs: this.dayTimeMs }),
      ...(this.held === undefined ? {} : { heldPhase: this.held }),
    };
  }

  /** Fractional in-world hours since the start of day 0, so hour 31 is 07:00 on day 1. */
  private totalHours(atMs: number = this.dayTimeMs): number {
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
    if (this.held !== undefined) return this.held;
    const h = this.totalHours(this.dayTimeMs + (atMs - this.now)) % 24;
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
