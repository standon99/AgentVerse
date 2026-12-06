/** Sequential ids such as "f17" or "i3". Counters, not random ids, so replays produce identical ids. */
export class IdSource {
  private readonly counters: Map<string, number>;

  constructor(counters: Readonly<Record<string, number>> = {}) {
    this.counters = new Map(Object.entries(counters));
  }

  next(prefix: string): string {
    const n = (this.counters.get(prefix) ?? 0) + 1;
    this.counters.set(prefix, n);
    return `${prefix}${n}`;
  }

  toJSON(): Record<string, number> {
    return Object.fromEntries(this.counters);
  }
}
