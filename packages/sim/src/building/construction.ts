import type { AnimalSystem } from '../animals/animal-system.js';
import type { EventBus } from '../core/event-bus.js';
import { formatPoint } from '../core/geometry.js';
import type { IdSource } from '../core/id-source.js';
import type { PlacementSource, SimEvent } from '../events.js';
import type { Villager } from '../villagers/villager.js';
import { clearTreesCoveringTile } from '../world/clear-tree-room.js';
import { hasTag, type KindRegistries } from '../world/kinds.js';
import type { ProtectionPolicy } from '../world/protection.js';
import type { SimClock } from '../world/sim-clock.js';
import { footprintTiles, type Feature, type Placer, type TileGrid } from '../world/tile-grid.js';
import type { WorldEditor } from '../world/world-editor.js';
import type { PlaceableCatalog } from './placeables.js';
import type { PlacementPlan } from './placement-planner.js';
import type { Stockpile } from './stockpile.js';

export interface ConstructionDeps {
  readonly grid: TileGrid;
  readonly kinds: KindRegistries;
  readonly editor: WorldEditor;
  readonly protection: ProtectionPolicy;
  readonly catalog: PlaceableCatalog;
  readonly bus: EventBus<SimEvent>;
  readonly clock: SimClock;
  readonly ids: IdSource;
  readonly villagers: ReadonlyMap<string, Villager>;
  readonly animals: AnimalSystem;
  readonly stock: Stockpile;
  readonly note: (line: string) => void;
  readonly endTasksOn: (featureId: string, reason: string) => void;
}

/**
 * Construction sites: making them from a plan, taking materials and work from villagers,
 * finishing them into the real thing, and cancelling them. All site state lives on the
 * `construction_site` feature itself, so it saves, restores and moves with it.
 */
export class ConstructionService {
  private readonly d: ConstructionDeps;

  constructor(deps: ConstructionDeps) {
    this.d = deps;
  }

  /** Makes the sites for a plan (or the finished things, for instant kinds). */
  commit(plan: PlacementPlan, source: PlacementSource, immediate = false): { placementId: string; siteIds: string[] } {
    const placementId = this.d.ids.next('p');
    const siteIds: string[] = [];
    this.d.catalog.noteUsed(plan.placeable, this.d.clock.timeMs);
    for (const piece of plan.pieces) {
      const def = this.d.catalog.get(piece.placeable);
      if (def === undefined) continue;
      if (piece.absorbed && piece.dam !== undefined) {
        const feature = this.d.grid.featureAt(piece.x, piece.y)!;
        this.d.editor.planDamExtension(feature, { ...piece.dam, group: placementId }, source);
        continue;
      }
      // An animal stands among whatever is there; nothing is cleared for it.
      if ('animal' in def.becomes) {
        this.d.animals.add(def.becomes.animal, { x: piece.x, y: piece.y });
        continue;
      }
      // Decoration in the way (flowers, pebbles) is cleared; the planner allowed nothing else.
      for (const i of footprintTiles(piece, this.d.grid.width)) {
        const f = this.d.grid.featureAtIndex(i);
        if (f !== undefined) this.d.editor.changeFeature(f, null, source);
      }
      if (immediate || (def.instant && Object.values(def.cost).every((amount) => amount === 0))) {
        if (piece.dam !== undefined) {
          this.d.editor.placeFeature(piece.x, piece.y, 'dam', source, { dam: { ...piece.dam, group: placementId, holding: false } });
        } else {
          this.finishInto(piece, def.becomes, source);
        }
        continue;
      }
      const site = this.d.editor.placeFeature(piece.x, piece.y, 'construction_site', source, {
        size: { w: piece.w, h: piece.h },
        site: {
          placementId,
          placeable: def.id,
          partOf: plan.placeable,
          becomes: def.becomes,
          needs: { ...def.cost },
          delivered: {},
          workLeftMs: def.workMs,
          workTotalMs: def.workMs,
          // The crest and spillway travel with the site, and become the feature when the tile is done.
          ...(piece.dam !== undefined ? { dam: { group: placementId, crest: piece.dam.crest, spillway: piece.dam.spillway, axis: piece.dam.axis } } : {}),
        },
      });
      siteIds.push(site.id);
    }
    if (siteIds.length === 0 && plan.pieces.some((piece) => piece.dam !== undefined)) {
      this.d.editor.holdDamIfComplete(placementId, source);
      this.d.editor.recomputeWater();
    }
    return { placementId, siteIds };
  }

  openSites(): Feature[] {
    return this.d.grid.allFeatures().filter((f) => f.site !== undefined);
  }

  /** Materials a site still lacks. */
  missing(f: Feature): Record<string, number> {
    const out: Record<string, number> = {};
    const site = f.site;
    if (site === undefined) return out;
    for (const [item, n] of Object.entries(site.needs)) {
      const left = n - (site.delivered[item] ?? 0);
      if (left > 0) out[item] = left;
    }
    return out;
  }

  /**
   * What a villager should fetch before building a site: the nearest storehouse that holds
   * something the site still lacks after what the villager already carries, and how much to take
   * (what is lacking, up to the villager's room, from what the storehouse has). Null when there
   * is nothing to fetch, which is also the answer when there is no storehouse at all.
   */
  fetchPlan(villager: Villager, f: Feature): { readonly store: Feature; readonly take: Readonly<Record<string, number>> } | null {
    const wanted = this.wantedFromStock(villager, f);
    const items = Object.keys(wanted);
    if (items.length === 0) return null;
    const store = this.d.stock.nearestHolding(villager.position, items);
    if (store === undefined) return null;
    const take = this.takeFrom(store, wanted);
    return Object.keys(take).length === 0 ? null : { store, take };
  }

  /** The villager takes what the site lacks from the storehouse, as far as the stock and its arms allow. */
  collect(store: Feature, villager: Villager, site: Feature): string | null {
    const take = this.takeFrom(store, this.wantedFromStock(villager, site));
    const got = this.d.stock.take(store, take);
    const parts: string[] = [];
    for (const [item, n] of Object.entries(got)) {
      const moved = villager.adjust(item, n, this.d.kinds.items.get(item)?.carryLimit ?? Infinity);
      if (moved > 0) parts.push(`${moved} ${item}`);
    }
    return parts.length === 0 ? null : `took ${parts.join(', ')} from the storehouse at ${formatPoint(store)}`;
  }

  /** Per item: what the site lacks beyond what the villager carries, within the villager's room. */
  private wantedFromStock(villager: Villager, f: Feature): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [item, lacking] of Object.entries(this.missing(f))) {
      const carried = villager.count(item);
      const room = (this.d.kinds.items.get(item)?.carryLimit ?? Infinity) - carried;
      const n = Math.min(lacking - carried, room);
      if (n > 0) out[item] = n;
    }
    return out;
  }

  private takeFrom(store: Feature, wanted: Readonly<Record<string, number>>): Record<string, number> {
    const have = this.d.stock.contents(store.id);
    const out: Record<string, number> = {};
    for (const [item, n] of Object.entries(wanted)) {
      const m = Math.min(n, have[item] ?? 0);
      if (m > 0) out[item] = m;
    }
    return out;
  }

  /**
   * A villager hands over whatever it carries that the site still needs, then, once every
   * material is there, puts in `workMs` of work. Finishes the site when no work is left.
   */
  contribute(f: Feature, villager: Villager, workMs: number): string | null {
    const site = f.site;
    if (site === undefined) return null;
    const handed: string[] = [];
    for (const [item, left] of Object.entries(this.missing(f))) {
      const give = Math.min(left, villager.count(item));
      if (give <= 0) continue;
      villager.adjust(item, -give, Infinity);
      site.delivered[item] = (site.delivered[item] ?? 0) + give;
      handed.push(`${give} ${item}`);
    }
    const ready = Object.keys(this.missing(f)).length === 0;
    if (ready) site.workLeftMs = Math.max(0, site.workLeftMs - workMs);
    this.d.bus.emit({ type: 'siteProgress', timeMs: this.d.clock.timeMs, featureId: f.id, placementId: site.placementId, delivered: { ...site.delivered }, workLeftMs: site.workLeftMs, workTotalMs: site.workTotalMs });
    const parts: string[] = [];
    if (handed.length > 0) parts.push(`brought ${handed.join(', ')}`);
    if (ready && site.workLeftMs <= 0) {
      this.complete(f);
      parts.push('finished it');
    } else if (ready) {
      parts.push(`${Math.round(100 * (1 - site.workLeftMs / Math.max(1, site.workTotalMs)))}% built`);
    } else {
      parts.push(`still needs ${Object.entries(this.missing(f)).map(([k, n]) => `${n} ${k}`).join(', ')}`);
    }
    return parts.join('; ');
  }

  /** Turns a site into what it was for. */
  complete(f: Feature): void {
    const site = f.site;
    if (site === undefined) return;
    const by = f.placedBy;
    const at = { x: f.x, y: f.y };
    const piece = { x: f.x, y: f.y, w: f.w, h: f.h };
    this.finishInto(piece, site.becomes, by, f);
    const placementDone = !this.openSites().some((s) => s.site?.placementId === site.placementId);
    this.d.bus.emit({ type: 'siteCompleted', timeMs: this.d.clock.timeMs, featureId: f.id, placementId: site.placementId, placeable: site.placeable, partOf: site.partOf, placementDone, at, placedBy: by });
    // One line per placement, when its last piece is done, so a long road is one note.
    if (placementDone) {
      this.d.note(`${this.d.catalog.get(site.partOf)?.title ?? site.partOf} finished at ${formatPoint(at)}`);
    }
  }

  /**
   * Cancels a site. Delivered materials go back to the nearest villagers with room; what nobody
   * can carry is lost.
   */
  cancel(f: Feature, by: PlacementSource, reason: string): void {
    const site = f.site;
    if (site === undefined) return;
    const group = site.dam?.group;
    if (group !== undefined && this.d.editor.cancelDamExtension(group, by)) {
      // An extension with a missing tile must leave the old dam holding.
      for (const other of this.openSites()) {
        if (other.id === f.id || other.site?.dam?.group !== group) continue;
        this.d.endTasksOn(other.id, reason);
        this.cancel(other, by, reason);
      }
    }
    const near = [...this.d.villagers.values()].sort((a, b) => Math.max(Math.abs(a.x - f.x), Math.abs(a.y - f.y)) - Math.max(Math.abs(b.x - f.x), Math.abs(b.y - f.y)) || (a.id < b.id ? -1 : 1));
    for (const [item, n] of Object.entries(site.delivered)) {
      let left = n;
      const limit = this.d.kinds.items.get(item)?.carryLimit ?? Infinity;
      for (const v of near) {
        if (left <= 0) break;
        left -= v.adjust(item, left, limit);
      }
    }
    this.d.editor.changeFeature(f, null, by);
    this.d.bus.emit({ type: 'siteCancelled', timeMs: this.d.clock.timeMs, featureId: f.id, placementId: site.placementId, placeable: site.placeable, by, reason });
  }

  /** Whether `by` may cancel a site: the user always; the director only what it or nobody placed. */
  mayCancel(f: Feature, by: PlacementSource): boolean {
    return by === 'user' || f.placedBy !== 'user';
  }

  private finishInto(piece: { x: number; y: number; w: number; h: number }, becomes: { feature: string } | { ground: string }, by: Placer, site?: Feature): void {
    const { editor, grid, kinds, protection } = this.d;
    const tiles = footprintTiles(piece, grid.width);
    if ('feature' in becomes) {
      if (site === undefined) editor.placeFeature(piece.x, piece.y, becomes.feature, by, { size: { w: piece.w, h: piece.h } });
      else editor.changeFeature(site, becomes.feature, by);
      if (!hasTag(kinds.features.require(becomes.feature), 'built')) return;
    } else {
      if (site !== undefined) editor.changeFeature(site, null, by);
      for (const index of tiles) {
        const { x, y } = grid.pointOf(index);
        editor.setGround(x, y, becomes.ground, by, false);
      }
      if (becomes.ground !== 'road') return;
    }
    for (const index of tiles) {
      const { x, y } = grid.pointOf(index);
      for (const featureId of clearTreesCoveringTile(editor, protection, x, y)) {
        this.d.endTasksOn(featureId, 'the tree was cleared for construction');
      }
    }
  }

  /** Counts for the digest: sites and what they lack, grouped by placement. */
  summary(): { placementId: string; placeable: string; at: { x: number; y: number }; sites: number; missing: Record<string, number>; workLeftMs: number }[] {
    const groups = new Map<string, { placementId: string; placeable: string; at: { x: number; y: number }; sites: number; missing: Record<string, number>; workLeftMs: number }>();
    for (const f of this.openSites()) {
      const site = f.site;
      if (site === undefined) continue;
      // Bridge and gate pieces of a road or wall are reported under the placement as a whole.
      const g = groups.get(site.placementId) ?? { placementId: site.placementId, placeable: site.partOf, at: { x: f.x, y: f.y }, sites: 0, missing: {}, workLeftMs: 0 };
      g.sites++;
      g.workLeftMs += site.workLeftMs;
      for (const [k, n] of Object.entries(this.missing(f))) g.missing[k] = (g.missing[k] ?? 0) + n;
      groups.set(site.placementId, g);
    }
    return [...groups.values()];
  }

  isSite(f: Feature): boolean {
    const kind = this.d.kinds.features.get(f.kind);
    return kind !== undefined && hasTag(kind, 'site');
  }
}
