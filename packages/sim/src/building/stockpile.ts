import type { EventBus } from '../core/event-bus.js';
import { formatPoint, octile, type Point } from '../core/geometry.js';
import type { SimEvent } from '../events.js';
import { hasTag, type KindRegistries } from '../world/kinds.js';
import type { SimClock } from '../world/sim-clock.js';
import type { Feature, FeatureView, TileGrid } from '../world/tile-grid.js';

/** Tag that makes a finished feature a place to keep the village's materials. */
export const STORE_TAG = 'store';

export type StockLedger = Readonly<Record<string, Readonly<Record<string, number>>>>;

export interface StockpileDeps {
  readonly grid: TileGrid;
  readonly kinds: KindRegistries;
  readonly bus: EventBus<SimEvent>;
  readonly clock: SimClock;
}

/**
 * What the village's storehouses hold. A finished feature tagged `store` keeps a count per item,
 * kept here by the feature's id (so the contents move with the building and save with the world).
 * A storehouse that is removed takes its contents with it: they are lost, and the event says so.
 */
export class Stockpile {
  private readonly d: StockpileDeps;
  private readonly held = new Map<string, Record<string, number>>();

  constructor(deps: StockpileDeps, ledger: StockLedger = {}) {
    this.d = deps;
    for (const [id, items] of Object.entries(ledger)) {
      const kept = Object.fromEntries(Object.entries(items).filter(([, n]) => n > 0));
      if (Object.keys(kept).length > 0) this.held.set(id, kept);
    }
  }

  /**
   * A feature was removed or turned into something else (the editor says so, after its own event).
   * If it was a storehouse, what it held is lost.
   */
  featureGone(before: FeatureView, now: FeatureView | null): void {
    if (this.isStoreKind(before.kind) && (now === null || !this.isStoreKind(now.kind))) this.lose(before.id, before);
  }

  /** Finished storehouses, in tile order. */
  storehouses(): Feature[] {
    return this.d.grid.allFeatures().filter((f) => f.site === undefined && this.isStoreKind(f.kind));
  }

  contents(featureId: string): Readonly<Record<string, number>> {
    return { ...(this.held.get(featureId) ?? {}) };
  }

  /** Everything held, per storehouse that holds anything; what a snapshot saves. */
  ledger(): StockLedger {
    return Object.fromEntries([...this.held].map(([id, items]) => [id, { ...items }]));
  }

  /** How much of an item the storehouses hold in all. */
  total(item: string): number {
    let n = 0;
    for (const items of this.held.values()) n += items[item] ?? 0;
    return n;
  }

  deposit(store: Feature, items: Readonly<Record<string, number>>): void {
    const moved = clean(items);
    if (Object.keys(moved).length === 0) return;
    const mine = this.held.get(store.id) ?? {};
    for (const [item, n] of Object.entries(moved)) mine[item] = (mine[item] ?? 0) + n;
    this.held.set(store.id, mine);
    this.report(store, 'stored', moved, `${describe(moved)} stored at the storehouse at ${formatPoint(store)}`);
  }

  /** Takes what it can of the requested items; returns what was actually taken. */
  take(store: Feature, items: Readonly<Record<string, number>>): Record<string, number> {
    const mine = this.held.get(store.id) ?? {};
    const taken: Record<string, number> = {};
    for (const [item, want] of Object.entries(items)) {
      const n = Math.min(want, mine[item] ?? 0);
      if (n <= 0) continue;
      taken[item] = n;
      const left = (mine[item] ?? 0) - n;
      if (left > 0) mine[item] = left;
      else delete mine[item];
    }
    if (Object.keys(mine).length === 0) this.held.delete(store.id);
    if (Object.keys(taken).length > 0) this.report(store, 'taken', taken, `${describe(taken)} taken from the storehouse at ${formatPoint(store)}`);
    return taken;
  }

  /**
   * The nearest storehouse to `from` that holds at least one of the items, nearest first by
   * distance and then by id so the choice never depends on anything but the map.
   */
  nearestHolding(from: Point, items: readonly string[]): Feature | undefined {
    let best: Feature | undefined;
    let bestD = Infinity;
    for (const f of this.storehouses()) {
      const mine = this.held.get(f.id);
      if (mine === undefined || !items.some((i) => (mine[i] ?? 0) > 0)) continue;
      const d = octile(from, f);
      if (d < bestD || (d === bestD && best !== undefined && f.id < best.id)) {
        best = f;
        bestD = d;
      }
    }
    return best;
  }

  /** One entry per storehouse for the digest. */
  summary(): { readonly id: string; readonly at: Point; readonly stock: Readonly<Record<string, number>> }[] {
    return this.storehouses().map((f) => ({ id: f.id, at: { x: f.x, y: f.y }, stock: this.contents(f.id) }));
  }

  private isStoreKind(kindId: string): boolean {
    const kind = this.d.kinds.features.get(kindId);
    return kind !== undefined && hasTag(kind, STORE_TAG);
  }

  private lose(featureId: string, gone: { readonly x: number; readonly y: number }): void {
    const mine = this.held.get(featureId);
    if (mine === undefined) return;
    this.held.delete(featureId);
    const items = { ...mine };
    this.d.bus.emit({
      type: 'stockChanged',
      timeMs: this.d.clock.timeMs,
      featureId,
      at: { x: gone.x, y: gone.y },
      change: 'lost',
      items,
      stock: {},
      summary: `The storehouse at ${formatPoint(gone)} was removed; its ${describe(items)} ${Object.keys(items).length === 1 ? 'was' : 'were'} lost`,
    });
  }

  private report(store: Feature, change: 'stored' | 'taken', items: Readonly<Record<string, number>>, summary: string): void {
    this.d.bus.emit({ type: 'stockChanged', timeMs: this.d.clock.timeMs, featureId: store.id, at: { x: store.x, y: store.y }, change, items: { ...items }, stock: this.contents(store.id), summary });
  }
}

function clean(items: Readonly<Record<string, number>>): Record<string, number> {
  return Object.fromEntries(Object.entries(items).filter(([, n]) => n > 0));
}

/** "8 wood and 3 stone", "5 wood", "2 wood, 3 stone and 1 seeds". */
function describe(items: Readonly<Record<string, number>>): string {
  const parts = Object.entries(items).map(([k, n]) => `${n} ${k}`);
  return parts.length <= 1 ? (parts[0] ?? 'nothing') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}
