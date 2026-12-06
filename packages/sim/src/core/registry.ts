/**
 * A keyed collection of definitions. Terrain, features, items, actions, conditions and effects
 * are all registered data, so a theme can add a kind without touching simulation code.
 * Iteration follows registration order, which keeps every derived list deterministic.
 */
export class Registry<T extends { readonly id: string }> {
  private readonly items = new Map<string, T>();
  private readonly what: string;

  constructor(what: string, initial: readonly T[] = []) {
    this.what = what;
    for (const item of initial) this.register(item);
  }

  register(item: T): this {
    if (this.items.has(item.id)) throw new Error(`Duplicate ${this.what} "${item.id}".`);
    this.items.set(item.id, item);
    return this;
  }

  /** Swaps a registered definition for a new one with the same id (custom kinds being edited). */
  replace(item: T): this {
    if (!this.items.has(item.id)) throw new Error(`Unknown ${this.what} "${item.id}".`);
    this.items.set(item.id, item);
    return this;
  }

  unregister(id: string): boolean {
    return this.items.delete(id);
  }

  get(id: string): T | undefined {
    return this.items.get(id);
  }

  /** Like `get`, for ids that come from code or validated data, where absence is a bug. */
  require(id: string): T {
    const item = this.items.get(id);
    if (item === undefined) throw new Error(`Unknown ${this.what} "${id}".`);
    return item;
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  all(): readonly T[] {
    return [...this.items.values()];
  }

  ids(): readonly string[] {
    return [...this.items.keys()];
  }
}
