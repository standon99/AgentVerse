/**
 * A binary min-heap of integer payloads ordered by (priority, insertion order). The insertion
 * counter breaks ties, so searches over flat ground are deterministic and drain breadth-first.
 */
export class MinHeap {
  private readonly priorities: number[] = [];
  private readonly orders: number[] = [];
  private readonly values: number[] = [];
  private counter = 0;

  get size(): number {
    return this.values.length;
  }

  push(value: number, priority: number): void {
    this.priorities.push(priority);
    this.orders.push(this.counter++);
    this.values.push(value);
    this.up(this.values.length - 1);
  }

  /** Removes and returns the smallest entry's value; undefined when empty. */
  pop(): number | undefined {
    const n = this.values.length;
    if (n === 0) return undefined;
    const top = this.values[0];
    this.swap(0, n - 1);
    this.priorities.pop();
    this.orders.pop();
    this.values.pop();
    if (this.values.length > 0) this.down(0);
    return top;
  }

  /** The smallest priority, for callers that need to read it before popping. */
  peekPriority(): number | undefined {
    return this.priorities[0];
  }

  private less(a: number, b: number): boolean {
    const pa = this.priorities[a] as number;
    const pb = this.priorities[b] as number;
    if (pa !== pb) return pa < pb;
    return (this.orders[a] as number) < (this.orders[b] as number);
  }

  private up(i: number): void {
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(i, parent)) return;
      this.swap(i, parent);
      i = parent;
    }
  }

  private down(i: number): void {
    const n = this.values.length;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let best = i;
      if (l < n && this.less(l, best)) best = l;
      if (r < n && this.less(r, best)) best = r;
      if (best === i) return;
      this.swap(i, best);
      i = best;
    }
  }

  private swap(a: number, b: number): void {
    swapIn(this.priorities, a, b);
    swapIn(this.orders, a, b);
    swapIn(this.values, a, b);
  }
}

function swapIn(arr: number[], a: number, b: number): void {
  const t = arr[a] as number;
  arr[a] = arr[b] as number;
  arr[b] = t;
}
