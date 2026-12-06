/** How many past states an editor keeps by default; grids are small, so this is about 1 MB at worst. */
export const DEFAULT_HISTORY_LIMIT = 100;

/**
 * Undo and redo over immutable states (grids, or whole pieces). Pushing after an undo drops the
 * redo branch, as every editor does; the oldest states fall off past the limit. The states are
 * never copied, which is safe because they never change.
 */
export class EditHistory<T> {
  private readonly limit: number;
  private past: T[] = [];
  private future: T[] = [];
  private present: T;

  constructor(initial: T, limit = DEFAULT_HISTORY_LIMIT) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('the history limit must be a whole number of at least 1');
    this.present = initial;
    this.limit = limit;
  }

  get current(): T {
    return this.present;
  }

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  /** Number of steps that can be undone. */
  get depth(): number {
    return this.past.length;
  }

  /** Records a new state. Pushing the state already current records nothing (a click that changed no pixel). */
  push(state: T): T {
    if (state === this.present) return state;
    this.past.push(this.present);
    if (this.past.length > this.limit) this.past.splice(0, this.past.length - this.limit);
    this.present = state;
    this.future = [];
    return state;
  }

  undo(): T {
    const previous = this.past.pop();
    if (previous === undefined) return this.present;
    this.future.push(this.present);
    this.present = previous;
    return previous;
  }

  redo(): T {
    const next = this.future.pop();
    if (next === undefined) return this.present;
    this.past.push(this.present);
    this.present = next;
    return next;
  }

  /** Starts over from a state, forgetting everything (opening another piece). */
  reset(state: T): void {
    this.past = [];
    this.future = [];
    this.present = state;
  }
}
