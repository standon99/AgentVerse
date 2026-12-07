import type { Registry } from '../core/registry.js';
import type { FeatureKind } from '../world/kinds.js';
import type { TileGrid } from '../world/tile-grid.js';
import { damWaterElevation } from '../building/dam-planner.js';
import type { WaterTerrain } from './water-system.js';

/**
 * Presents a `TileGrid` to the water system. `overrides` swaps the feature kind on chosen tiles
 * (null = empty), which lets callers ask "what would the water do if…" without touching the world.
 * `raised` is the elevation a planned dam would show the water, on tiles that are not built yet.
 */
export class GridWaterTerrain implements WaterTerrain {
  readonly width: number;
  readonly height: number;
  private readonly grid: TileGrid;
  private readonly kinds: Registry<FeatureKind>;
  private readonly overrides: ReadonlyMap<number, string | null>;
  private readonly raised: ReadonlyMap<number, number>;

  constructor(
    grid: TileGrid,
    kinds: Registry<FeatureKind>,
    overrides: ReadonlyMap<number, string | null> = new Map(),
    raised: ReadonlyMap<number, number> = new Map(),
  ) {
    this.grid = grid;
    this.kinds = kinds;
    this.overrides = overrides;
    this.raised = raised;
    this.width = grid.width;
    this.height = grid.height;
  }

  /**
   * Ground, unless a finished dam stands here (or a planned one is passed in `raised`).
   * The crest is a raise, never a cut: a bank already higher than the crest stays as it is.
   */
  elevationAt(index: number): number {
    const ground = this.grid.elevationArray()[index] as number;
    const planned = this.raised.get(index);
    if (planned !== undefined) return planned;
    if (this.overrides.has(index)) return ground;
    const feature = this.grid.featureAtIndex(index);
    const dam = feature?.dam;
    if (feature?.kind === 'dam' && dam?.holding === true) return damWaterElevation(ground, dam.crest, dam.spillway);
    return ground;
  }

  isSpringAt(index: number): boolean {
    return this.kindAt(index)?.emitsWater === true;
  }

  private kindAt(index: number): FeatureKind | undefined {
    const override = this.overrides.get(index);
    if (override === null) return undefined;
    const kindId = override ?? this.grid.featureAtIndex(index)?.kind;
    return kindId === undefined ? undefined : this.kinds.get(kindId);
  }
}
