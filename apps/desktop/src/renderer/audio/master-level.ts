import type { AudioParamLike } from './context.js';

/**
 * Remembers where the master gain is heading, so a ramp that starts in the middle
 * of another one begins from the level reached so far, not from the old target.
 */
export class MasterLevel {
  private from: number;
  private to: number;
  private startedAt = 0;
  private duration = 0;

  constructor(initial: number) {
    this.from = initial;
    this.to = initial;
  }

  /** Jumps to a level with no ramp (before a context exists). */
  set(level: number): void {
    this.from = level;
    this.to = level;
    this.duration = 0;
  }

  /** The level at audio time `now`. */
  at(now: number): number {
    if (this.duration <= 0) return this.to;
    const t = (now - this.startedAt) / this.duration;
    if (t <= 0) return this.from;
    if (t >= 1) return this.to;
    return this.from + (this.to - this.from) * t;
  }

  /** Ramps the real gain parameter from the level reached so far to `to` over `seconds`. */
  ramp(gain: AudioParamLike, now: number, to: number, seconds: number): void {
    const from = this.at(now);
    this.from = from;
    this.to = to;
    this.startedAt = now;
    this.duration = seconds;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(from, now);
    gain.linearRampToValueAtTime(to, now + seconds);
  }
}
