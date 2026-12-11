/** How long to keep a Claude program ready for its next prompt. */
export const CLAUDE_IDLE_MS = 5 * 60_000;

/** The number of idle Claude programs the village can keep ready at once. */
export const MAX_IDLE_CLAUDE_PROCESSES = 3;

/** Schedules a cancellable idle stop so tests can advance time without waiting. */
export type ScheduleIdle = (ms: number, stop: () => void) => () => void;

/** Tracks idle programs in order of when they last became idle. */
export class IdleClaudeProcesses {
  private readonly idle = new Map<string, { cancel: () => void; stop: () => void }>();

  constructor(private readonly schedule: ScheduleIdle = (ms, stop) => {
    const timer = setTimeout(stop, ms);
    timer.unref();
    return () => clearTimeout(timer);
  }) {}

  /** Removes a program from idle tracking as soon as it starts work or closes. */
  remove(id: string): void {
    this.idle.get(id)?.cancel();
    this.idle.delete(id);
  }

  /** Starts the idle timeout and evicts the oldest idle program if needed. */
  add(id: string, stop: () => void): void {
    if (this.idle.has(id)) return;
    const expire = (): void => {
      this.remove(id);
      stop();
    };
    this.idle.set(id, { cancel: this.schedule(CLAUDE_IDLE_MS, expire), stop: expire });
    if (this.idle.size > MAX_IDLE_CLAUDE_PROCESSES) this.idle.values().next().value?.stop();
  }
}
