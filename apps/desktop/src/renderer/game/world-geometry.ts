import type { TilePoint } from '@agent-village/protocol';

/** World coordinates are art pixels; one tile is this many. Must match the manifest's `tileSize`. */
export const TILE_PX = 32;
/** Feet stand this far down their tile: in front of anything rooted on the row above, behind trees on their own row. */
const FEET_IN_TILE = 28;

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export interface WorldBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** Where a villager's feet are drawn, in world pixels, for a (fractional) tile position. */
export function feetPixel(tileX: number, tileY: number): Vec2 {
  return { x: (tileX + 0.5) * TILE_PX, y: tileY * TILE_PX + FEET_IN_TILE };
}

/**
 * The centre of a tile, in world pixels. The terrain's corner tiles sit half a tile up and left
 * of the cells, but their corners are cell centres, so a cell's water is centred here too.
 */
export function tileCentre(tileX: number, tileY: number): Vec2 {
  return { x: (tileX + 0.5) * TILE_PX, y: (tileY + 0.5) * TILE_PX };
}

/** The tile under a world pixel. */
export function tileAt(world: Vec2): TilePoint {
  return { x: Math.floor(world.x / TILE_PX), y: Math.floor(world.y / TILE_PX) };
}

/** The visible body of a villager, around its feet, for hit tests and bubble anchors. */
export const VILLAGER_BODY = { width: 22, height: 46 } as const;

export function villagerBounds(feet: Vec2, lift = 0): WorldBounds {
  return {
    minX: feet.x - VILLAGER_BODY.width / 2,
    maxX: feet.x + VILLAGER_BODY.width / 2,
    minY: feet.y - VILLAGER_BODY.height - lift,
    maxY: feet.y - lift,
  };
}

/** A dormant villager untouched for this long gets the "old" marker. */
export const OLD_VILLAGER_AFTER_MS = 14 * 24 * 60 * 60 * 1000;

export function isOldVillager(lastActiveAt: string, now: Date): boolean {
  const last = Date.parse(lastActiveAt);
  return Number.isFinite(last) && now.getTime() - last > OLD_VILLAGER_AFTER_MS;
}
