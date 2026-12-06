/**
 * The only source of randomness in the simulation. Mulberry32: tiny, fast, and its whole state
 * is one 32-bit integer, so a snapshot can store it exactly and a restored world continues the
 * very same sequence.
 */
export class SeededRandom {
  private s: number;

  constructor(seed: number | string) {
    this.s = typeof seed === 'number' ? seed >>> 0 : hashString(seed);
  }

  /** The generator's state, for snapshots. */
  get state(): number {
    return this.s;
  }

  set state(value: number) {
    this.s = value >>> 0;
  }

  /** A float in [0, 1). */
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** An integer in [min, maxExclusive). */
  int(min: number, maxExclusive: number): number {
    return min + Math.floor(this.next() * (maxExclusive - min));
  }

  chance(probability: number): boolean {
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T | undefined {
    if (items.length === 0) return undefined;
    return items[this.int(0, items.length)];
  }

  /** Picks an item with probability proportional to its weight. Non-positive weights are never picked. */
  weighted<T>(items: readonly T[], weightOf: (item: T) => number): T | undefined {
    let total = 0;
    for (const item of items) total += Math.max(0, weightOf(item));
    if (total <= 0) return undefined;
    let roll = this.next() * total;
    for (const item of items) {
      const w = Math.max(0, weightOf(item));
      if (w <= 0) continue;
      roll -= w;
      if (roll < 0) return item;
    }
    // Floating-point leftovers land on the last positive item.
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i] as T;
      if (weightOf(item) > 0) return item;
    }
    return undefined;
  }

  /** Fisher-Yates shuffle into a new array. */
  shuffled<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = this.int(0, i + 1);
      const tmp = out[i] as T;
      out[i] = out[j] as T;
      out[j] = tmp;
    }
    return out;
  }

  /**
   * An independent generator derived from this one's current state and a label. World generation
   * uses one per stage, so adding a draw to one stage does not reshuffle every later stage.
   */
  fork(label: string): SeededRandom {
    return new SeededRandom((hashString(label) ^ Math.imul(this.s, 0x9e3779b1)) >>> 0);
  }
}

/** FNV-1a: turns a text seed such as "village" into a 32-bit number. */
export function hashString(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
