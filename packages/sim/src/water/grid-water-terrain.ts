import type { Registry } from '../core/registry.js';
import type { FeatureKind } from '../world/kinds.js';
import type { TileGrid } from '../world/tile-grid.js';
import type { WaterTerrain } from './water-system.js';

/**
 * Presents a `TileGrid` to the water system. `overrides` swaps the feature kind on chosen tiles
 * (null = empty), which lets callers ask "what would the water do if a dam stood here?" without
 * touching the world.
 */
export class GridWaterTerrain implements WaterTerrain {
  readonly width: number;
  readonly height: number;
  private readonly grid: TileGrid;
  private readonly kinds: Registry<FeatureKind>;
  private readonly overrides: ReadonlyMap<number, string | null>;

  constructor(grid: TileGrid, kinds: Registry<FeatureKind>, overrides: ReadonlyMap<number, string | null> = new Map()) {
    this.grid = grid;
    this.kinds = kinds;
    this.overrides = overrides;
    this.width = grid.width;
    this.height = grid.height;
  }

  elevationAt(index: number): number {
    return this.grid.elevationArray()[index] as number;
  }

  blocksWaterAt(index: number): boolean {
    return this.kindAt(index)?.blocksWater === true;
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
