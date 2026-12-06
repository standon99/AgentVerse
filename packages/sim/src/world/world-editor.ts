import type { EventBus } from '../core/event-bus.js';
import type { IdSource } from '../core/id-source.js';
import type { SeededRandom } from '../core/random.js';
import type { SimEvent } from '../events.js';
import { GridWaterTerrain } from '../water/grid-water-terrain.js';
import { diffWater, type WaterChange, type WaterField, type WaterSystem } from '../water/water-system.js';
import type { FeatureKind, KindRegistries } from './kinds.js';
import type { SimClock } from './sim-clock.js';
import type { Feature, FeatureView, Placer, TileGrid } from './tile-grid.js';

export interface WorldEditorDeps {
  readonly grid: TileGrid;
  readonly kinds: KindRegistries;
  readonly water: WaterSystem;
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

  constructor(deps: WorldEditorDeps) {
    this.deps = deps;
  }

  get grid(): TileGrid {
    return this.deps.grid;
  }

  get kinds(): KindRegistries {
    return this.deps.kinds;
  }

  /** The latest computed water, including which tiles are standing water. */
  get waterField(): WaterField | null {
    return this.lastField;
  }

  placeFeature(x: number, y: number, kindId: string, by: Placer): Feature {
    const kind = this.deps.kinds.features.require(kindId);
    const feature: Feature = {
      id: this.deps.ids.next('f'),
      kind: kindId,
      x,
      y,
      usesLeft: kind.harvest?.uses ?? 0,
      placedBy: by,
      changeAtMs: this.scheduleChange(kind),
    };
    this.deps.grid.addFeature(feature);
    this.emitFeature(x, y, null, feature, by);
    if (affectsWater(kind)) this.recomputeWater();
    return feature;
  }

  /** Changes a feature into another kind in place (tree to stump), or removes it when `kindId` is null. */
  changeFeature(feature: Feature, kindId: string | null, by: Placer): Feature | null {
    const before = { ...feature };
    const oldKind = this.deps.kinds.features.require(feature.kind);
    if (kindId === null) {
      this.deps.grid.removeFeature(feature);
      this.emitFeature(feature.x, feature.y, before, null, by);
      if (affectsWater(oldKind)) this.recomputeWater();
      return null;
    }
    const kind = this.deps.kinds.features.require(kindId);
    feature.kind = kindId;
    feature.usesLeft = kind.harvest?.uses ?? 0;
    feature.changeAtMs = this.scheduleChange(kind);
    // Ownership follows the hand that last shaped it; a user-placed tree chopped by the user stays the user's stump.
    feature.placedBy = by === 'world' ? feature.placedBy : by;
    this.deps.grid.touch();
    this.emitFeature(feature.x, feature.y, before, feature, by);
    if (affectsWater(oldKind) || affectsWater(kind)) this.recomputeWater();
    return feature;
  }

  /** Records a harvest that leaves the feature in place with fewer uses. */
  noteUsed(feature: Feature, by: Placer): void {
    const before = { ...feature, usesLeft: feature.usesLeft + 1 };
    this.emitFeature(feature.x, feature.y, before, feature, by);
  }

  setGround(x: number, y: number, kindId: string, by: Placer): void {
    this.deps.kinds.ground.require(kindId);
    this.deps.grid.setGround(x, y, kindId);
    this.deps.bus.emit({ type: 'groundChanged', timeMs: this.deps.clock.timeMs, x, y, ground: kindId, elevation: this.deps.grid.elevationAt(x, y) });
    if (by === 'user') this.deps.grid.markUserTile(x, y, true);
  }

  setElevation(x: number, y: number, value: number, by: Placer): void {
    this.deps.grid.setElevation(x, y, value);
    this.deps.bus.emit({ type: 'groundChanged', timeMs: this.deps.clock.timeMs, x, y, ground: this.deps.grid.groundAt(x, y), elevation: this.deps.grid.elevationAt(x, y) });
    if (by === 'user') this.deps.grid.markUserTile(x, y, true);
    this.recomputeWater();
  }

  /** Recomputes all water from the terrain and reports the tiles whose depth changed. */
  recomputeWater(): WaterChange[] {
    const field = this.deps.water.compute(new GridWaterTerrain(this.deps.grid, this.deps.kinds.features));
    const before = this.deps.grid.waterArray().slice();
    this.lastField = field;
    const changes = diffWater(before, field.depth, this.deps.grid.width);
    if (changes.length > 0) {
      this.deps.grid.setWaterDepths(field.depth);
      this.deps.bus.emit({ type: 'waterChanged', timeMs: this.deps.clock.timeMs, changes });
    }
    return changes;
  }

  /** What the water would be with the given tiles' features swapped (null = empty). Changes nothing. */
  previewWater(overrides: ReadonlyMap<number, string | null>): WaterField {
    return this.deps.water.compute(new GridWaterTerrain(this.deps.grid, this.deps.kinds.features, overrides));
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
      after: after === null ? null : { ...after },
      by,
    });
  }
}

function affectsWater(kind: FeatureKind): boolean {
  return kind.blocksWater || kind.emitsWater;
}
