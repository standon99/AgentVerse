import type { TilePoint, WorldFeature } from '@agentverse/protocol';

export type GhostState = 'allowed' | 'caution' | 'refused';

/** What the scene draws as the translucent preview of something about to be placed or moved. */
export interface Ghost {
  /** Changes whenever what is drawn changes, so the scene rebuilds only then. */
  readonly key: string;
  /** Features to draw with their real sprites, translucent. Empty for things that become ground. */
  readonly features: readonly WorldFeature[];
  /** Source tile for the picture of an older feature while it is carried. */
  readonly artOrigin?: TilePoint;
  /** Every tile it covers. The outline follows `tileStates` when set, otherwise `state` around the whole footprint. */
  readonly tiles: readonly TilePoint[];
  readonly state: GhostState;
  /**
   * One colour per tile, for a stroke or a rectangle. Absent for a single piece and for a move,
   * which get one outline round the whole footprint.
   */
  readonly tileStates?: readonly GhostState[];
}

/** Tiles to mark in the erase colour: the feature the eraser is over. */
export interface Highlight {
  readonly key: string;
  readonly tiles: readonly TilePoint[];
}
