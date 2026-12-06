import type { TilePoint, WorldFeature } from '@agent-village/protocol';

/** What the scene draws as the translucent preview of something about to be placed or moved. */
export interface Ghost {
  /** Changes whenever what is drawn changes, so the scene rebuilds only then. */
  readonly key: string;
  /** Features to draw with their real sprites, translucent. Empty for things that become ground. */
  readonly features: readonly WorldFeature[];
  /** Every tile it covers, outlined and washed in the allowed or not-allowed colour. */
  readonly tiles: readonly TilePoint[];
  readonly allowed: boolean;
}

/** Tiles to mark in the erase colour: the feature the eraser is over. */
export interface Highlight {
  readonly key: string;
  readonly tiles: readonly TilePoint[];
}
