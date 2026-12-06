import type { FeatureView } from './tile-grid.js';

/** Read-only access to the map for renderers and the app. `TileGrid` implements it. */
export interface MapView {
  readonly width: number;
  readonly height: number;
  /** Increases whenever anything on the map changes; cheap to poll for redraws. */
  readonly version: number;
  groundAt(x: number, y: number): string;
  elevationAt(x: number, y: number): number;
  waterAt(x: number, y: number): number;
  featureAt(x: number, y: number): FeatureView | undefined;
  featureById(id: string): FeatureView | undefined;
  isUserTile(x: number, y: number): boolean;
  inBounds(x: number, y: number): boolean;
}
