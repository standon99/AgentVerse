import type { Point } from '../core/geometry.js';
import type { EventBus } from '../core/event-bus.js';
import type { IdSource } from '../core/id-source.js';
import type { SeededRandom } from '../core/random.js';
import type { SimEvent } from '../events.js';
import { joinLoneDams } from '../building/dam-planner.js';
import { GridWaterTerrain } from '../water/grid-water-terrain.js';
import { expandedWater } from '../water/expanded-water.js';
import type { WorldSnapshot } from '../persistence/snapshot.js';
import { diffWater, type WaterChange, type WaterField, type WaterSystem } from '../water/water-system.js';
import { drawVariant, takesVariant } from './feature-variant.js';
import { footprintOf, type FeatureKind, type KindRegistries } from './kinds.js';
import type { SimClock } from './sim-clock.js';
import { copyFeature, type DamSite, type DamState, type Feature, type FeatureView, type Placer, type SiteState, type TileGrid } from './tile-grid.js';

export interface WorldEditorDeps {
  readonly grid: TileGrid;
  readonly kinds: KindRegistries;
  readonly water: WaterSystem;
  readonly expandedFrom?: WorldSnapshot['expandedFrom'];
  readonly bus: EventBus<SimEvent>;
  readonly clock: SimClock;
  readonly rng: SeededRandom;
  readonly ids: IdSource;
}

/**
 * The single place that changes the map. It keeps the side effects of a change together: the
 * event, the schedule of the feature's next natural change, and recomputing water when the
 * change could move water. It does not decide whether a change is allowed; callers check
 * `ProtectionPolicy` and action rules first.
 */
export class WorldEditor {
  private readonly deps: WorldEditorDeps;
  private lastField: WaterField | null = null;
  private goneListener: ((before: FeatureView, now: FeatureView | null) => void) | null = null;

  constructor(deps: WorldEditorDeps) {
    this.deps = deps;
  }

  get grid(): TileGrid {
    return this.deps.grid;
  }

  get kinds(): KindRegistries {
    return this.deps.kinds;
  }

  /**
   * Called once a feature has been removed or has become another kind, after the change event, so
   * what hung on it (a storehouse's contents) can follow it out of the world.
   */
  onFeatureGone(listener: (before: FeatureView, now: FeatureView | null) => void): void {
    this.goneListener = listener;
  }

  /** The latest computed water, including which tiles are standing water. */
  get waterField(): WaterField | null {
    return this.lastField;
  }

  /**
   * Puts a feature with its top-left tile at (x, y). Its footprint comes from the kind unless
   * `size` is given (construction sites take the size of what they will become). A natural kind
   * gets the `variant` given, or one drawn from the seeded source, and keeps it for life.
   */
  placeFeature(x: number, y: number, kindId: string, by: Placer, extra: { size?: { w: number; h: number }; site?: SiteState; variant?: number; dam?: Feature['dam'] } = {}): Feature {
    const kind = this.deps.kinds.features.require(kindId);
    const size = extra.size ?? footprintOf(kind);
    const id = this.deps.ids.next('f');
    // A dam put down by hand (not as a planned run) is the old one-tile dam: height 2, its own spillway.
    const dam = extra.dam ?? (kindId === 'dam'
      ? { group: id, crest: this.deps.grid.elevationAt(x, y) + 2, spillway: true, axis: 'row' as const, holding: true }
      : undefined);
    const variant = extra.variant ?? (takesVariant(kind) ? drawVariant(this.deps.rng, id) : undefined);
    const feature: Feature = {
      id,
      kind: kindId,
      x,
      y,
      w: size.w,
      h: size.h,
      usesLeft: kind.harvest?.uses ?? 0,
      placedBy: by,
      changeAtMs: this.scheduleChange(kind),
      ...(variant !== undefined ? { variant } : {}),
      ...(extra.site !== undefined ? { site: extra.site } : {}),
      ...(dam !== undefined ? { dam } : {}),
    };
    this.deps.grid.addFeature(feature);
    this.emitFeature(x, y, null, feature, by);
    // A dam put down by hand beside another one-tile dam joins it: one wall, one spillway.
    if (kindId === 'dam' && extra.dam === undefined) {
      for (const joined of joinLoneDams(this.deps.grid)) {
        this.emitFeature(joined.feature.x, joined.feature.y, joined.before, joined.feature, by);
      }
    }
    if (affectsWater(kind) && dam?.holding !== false) this.recomputeWater();
    return feature;
  }

  parkCart(cart: Feature, at: Point): void {
    cart.x = at.x;
    cart.y = at.y;
    this.deps.grid.addFeature(cart);
    this.emitFeature(at.x, at.y, null, cart, cart.placedBy);
  }

  /** Changes a feature into another kind in place (tree to stump), or removes it when `kindId` is null. */
  changeFeature(feature: Feature, kindId: string | null, by: Placer): Feature | null {
    const before = copyFeature(feature);
    const oldKind = this.deps.kinds.features.require(feature.kind);
    if (kindId === null) {
      this.deps.grid.removeFeature(feature);
      this.emitFeature(feature.x, feature.y, before, null, by);
      if (affectsWater(oldKind)) this.recomputeWater();
      this.goneListener?.(before, null);
      return null;
    }
    const kind = this.deps.kinds.features.require(kindId);
    const pendingDam = feature.site?.dam;
    feature.kind = kindId;
    feature.usesLeft = kind.harvest?.uses ?? 0;
    feature.changeAtMs = this.scheduleChange(kind);
    // A site that becomes the real thing sheds its bookkeeping. A dam keeps the crest it was planned with.
    if (kindId !== 'construction_site') {
      if (pendingDam !== undefined && kindId === 'dam') feature.dam = { ...pendingDam, holding: false };
      else if (kindId === 'dam' && feature.dam === undefined) {
        feature.dam = { group: feature.id, crest: this.deps.grid.elevationAt(feature.x, feature.y) + 2, spillway: true, axis: 'row', holding: true };
      }
      delete feature.site;
    }
    if (feature.dam !== undefined) this.holdDamIfComplete(feature.dam.group, by, feature.id);
    // A stump left by felling belongs to nature, even when the user ordered the work.
    if (kindId === 'stump' && oldKind.tags.includes('tree')) feature.placedBy = 'world';
    else if (by !== 'world') feature.placedBy = by;
    this.deps.grid.touch();
    this.emitFeature(feature.x, feature.y, before, feature, by);
    if (affectsWater(oldKind) || affectsWater(kind)) this.recomputeWater();
    if (kindId !== before.kind) this.goneListener?.(before, copyFeature(feature));
    return feature;
  }

  /** Records a harvest that leaves the feature in place with fewer uses. */
  noteUsed(feature: Feature, by: Placer): void {
    const before = { ...copyFeature(feature), usesLeft: feature.usesLeft + 1 };
    this.emitFeature(feature.x, feature.y, before, feature, by);
  }

  /** Records that a site's bookkeeping changed (materials delivered, work done). */
  noteSite(feature: Feature, by: Placer): void {
    this.emitFeature(feature.x, feature.y, copyFeature(feature), feature, by);
  }

  /** Moves a feature with its whole footprint. The caller has checked that it fits. */
  moveFeature(feature: Feature, x: number, y: number, by: Placer): void {
    const from = { x: feature.x, y: feature.y };
    this.deps.grid.moveFeature(feature, x, y);
    if (by === 'user') feature.placedBy = 'user';
    this.deps.bus.emit({ type: 'featureMoved', timeMs: this.deps.clock.timeMs, featureId: feature.id, from, to: { x, y }, feature: copyFeature(feature), by });
    if (affectsWater(this.deps.kinds.features.require(feature.kind))) this.recomputeWater();
  }

  /**
   * `markUser` false is for ground villagers built at the user's request (a farm plot): it is the
   * user's to keep, but villagers must still be free to work it.
   */
  setGround(x: number, y: number, kindId: string, by: Placer, markUser = true): void {
    this.deps.kinds.ground.require(kindId);
    this.deps.grid.setGround(x, y, kindId);
    this.deps.bus.emit({ type: 'groundChanged', timeMs: this.deps.clock.timeMs, x, y, ground: kindId, elevation: this.deps.grid.elevationAt(x, y) });
    if (by === 'user' && markUser) this.deps.grid.markUserTile(x, y, true);
  }

  setElevation(x: number, y: number, value: number, by: Placer): void {
    this.deps.grid.setElevation(x, y, value);
    this.deps.bus.emit({ type: 'groundChanged', timeMs: this.deps.clock.timeMs, x, y, ground: this.deps.grid.groundAt(x, y), elevation: this.deps.grid.elevationAt(x, y) });
    if (by === 'user') this.deps.grid.markUserTile(x, y, true);
    this.recomputeWater();
  }

  /** Standing flags from the previous pass, so a lake can be noticed even where the depth number stays 1. */
  private lastStanding: Uint8Array | null = null;

  /** Recomputes all water from the terrain and reports the tiles whose depth changed, plus tiles that became a lake. */
  recomputeWater(): WaterChange[] {
    const field = this.previewWater(new Map());
    const before = this.deps.grid.waterArray().slice();
    const wasStanding = this.lastStanding;
    this.lastField = field;
    this.lastStanding = Uint8Array.from(field.standing);
    const changes = diffWater(before, field.depth, this.deps.grid.width);
    if (wasStanding !== null) {
      for (let i = 0; i < field.standing.length; i++) {
        if (field.standing[i] !== 1 || wasStanding[i] === 1) continue;
        const { x, y } = this.deps.grid.pointOf(i);
        if (changes.some((c) => c.x === x && c.y === y)) continue;
        const depth = field.depth[i] as number;
        changes.push({ x, y, from: depth, to: depth });
      }
    }
    if (changes.length > 0) {
      this.deps.grid.setWaterDepths(field.depth);
      this.deps.bus.emit({ type: 'waterChanged', timeMs: this.deps.clock.timeMs, changes });
    }
    return changes;
  }

  /**
   * What the water would be with the given tiles' features swapped (null = empty), and with
   * `raised` elevations where a dam is only being planned. Changes nothing.
   */
  previewWater(overrides: ReadonlyMap<number, string | null>, raised: ReadonlyMap<number, number> = new Map()): WaterField {
    const { grid, kinds, water, expandedFrom } = this.deps;
    const terrain = new GridWaterTerrain(grid, kinds.features, overrides, raised);
    if (expandedFrom === undefined) return water.compute(terrain);
    const isNewLand = (index: number): boolean => index % grid.width >= expandedFrom.width
      || Math.floor(index / grid.width) >= expandedFrom.height;
    const edited = [...raised.keys(), ...overrides.keys()].some(isNewLand)
      || grid.allFeatures().some((feature) => isNewLand(grid.index(feature.x, feature.y))
        && (feature.dam?.holding || kinds.features.get(feature.kind)?.emitsWater));
    return edited ? water.compute(terrain) : expandedWater(water, terrain, expandedFrom);
  }

  planDamExtension(feature: Feature, plan: DamSite, by: Placer): void {
    const before = copyFeature(feature);
    feature.pendingDam = plan;
    this.emitFeature(feature.x, feature.y, before, feature, by);
  }

  cancelDamExtension(group: string, by: Placer): boolean {
    let cancelled = false;
    for (const feature of this.deps.grid.allFeatures()) {
      if (feature.pendingDam?.group !== group) continue;
      const before = copyFeature(feature);
      delete feature.pendingDam;
      this.emitFeature(feature.x, feature.y, before, feature, by);
      cancelled = true;
    }
    return cancelled;
  }

  restoreDam(feature: Feature, dam: DamState): void {
    const before = copyFeature(feature);
    feature.dam = { ...dam };
    delete feature.pendingDam;
    this.deps.grid.touch();
    this.emitFeature(feature.x, feature.y, before, feature, 'user');
    this.recomputeWater();
  }

  /** Switch the whole line to the new plan together, after the last site is finished. */
  holdDamIfComplete(group: string, by: Placer, completingId?: string): void {
    const features = this.deps.grid.allFeatures();
    if (features.some((other) => other.site?.dam?.group === group)) return;
    const changes: { before: Feature; after: Feature }[] = [];
    for (const other of features) {
      const dam = other.pendingDam?.group === group ? other.pendingDam : other.dam;
      if (other.kind !== 'dam' || dam?.group !== group) continue;
      if (other.id !== completingId) changes.push({ before: copyFeature(other), after: other });
      other.dam = { ...dam, holding: true };
      delete other.pendingDam;
    }
    this.deps.grid.touch();
    for (const { before, after } of changes) this.emitFeature(after.x, after.y, before, after, by);
  }

  private scheduleChange(kind: FeatureKind): number | null {
    const t = kind.transition;
    if (t === undefined) return null;
    return this.deps.clock.timeMs + t.afterMs + Math.floor(this.deps.rng.next() * t.jitterMs);
  }

  private emitFeature(x: number, y: number, before: FeatureView | null, after: Feature | null, by: Placer): void {
    this.deps.bus.emit({
      type: 'featureChanged',
      timeMs: this.deps.clock.timeMs,
      x,
      y,
      before,
      after: after === null ? null : copyFeature(after),
      by,
    });
  }
}

function affectsWater(kind: FeatureKind): boolean {
  return kind.blocksWater || kind.emitsWater;
}
