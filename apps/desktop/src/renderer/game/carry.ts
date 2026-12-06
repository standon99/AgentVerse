import type { TilePoint, VillagerId } from '@agent-village/protocol';
import type { WorldState } from './world-state.js';

/** A carried villager's sprite is raised this many art pixels; its shadow stays on the ground. */
export const CARRY_LIFT = 6;
/** The feet hang this far below the pointer, so the hand holds the villager by the shoulders. */
export const CARRY_HANG = 14;
/** Holding the pointer this close to a window edge scrolls the view, in screen pixels. */
export const EDGE_MARGIN = 40;
/** Scroll speed at the very edge, in screen pixels per millisecond; it ramps up from zero at the margin. */
export const EDGE_SPEED = 0.8;

/**
 * Whether a carried villager could be put down on a tile, by the same rules the simulation
 * applies (on the map, nothing blocking, dry, nobody standing there). Only for the outline under
 * the villager: the simulation decides for real when it is dropped.
 */
export function canDropOn(world: WorldState, villagerId: VillagerId, tile: TilePoint): boolean {
  if (!world.inBounds(tile.x, tile.y) || world.waterAt(tile.x, tile.y) > 0) return false;
  const feature = world.featureAt(tile.x, tile.y);
  if (feature && world.kind(feature.kind)?.blocksMovement) return false;
  for (const other of world.villagers()) {
    if (other.id === villagerId) continue;
    const at = other.motion.restingTile;
    if (at.x === tile.x && at.y === tile.y) return false;
  }
  return true;
}

/**
 * Whether a carried animal could be put down on a tile, for the outline only: on the map, not
 * under a blocking feature, and dry unless it swims. The simulation decides when it is dropped.
 */
export function canDropAnimalOn(world: WorldState, swims: boolean, tile: TilePoint): boolean {
  if (!world.inBounds(tile.x, tile.y)) return false;
  if (world.waterAt(tile.x, tile.y) > 0 && !swims) return false;
  const feature = world.featureAt(tile.x, tile.y);
  return !(feature && world.kind(feature.kind)?.blocksMovement);
}

/**
 * How far to scroll the view this frame while carrying with the pointer near an edge: nothing
 * outside the margin, faster the closer to the edge. Positive dx moves the view to show more on
 * the right, so the camera pans by the negative.
 */
export function edgeScroll(point: { x: number; y: number }, viewport: { width: number; height: number }, deltaMs: number): { dx: number; dy: number } {
  const axis = (value: number, size: number): number => {
    if (size <= EDGE_MARGIN * 2) return 0;
    if (value < EDGE_MARGIN) return -((EDGE_MARGIN - Math.max(0, value)) / EDGE_MARGIN);
    if (value > size - EDGE_MARGIN) return (Math.min(size, value) - (size - EDGE_MARGIN)) / EDGE_MARGIN;
    return 0;
  };
  return { dx: axis(point.x, viewport.width) * EDGE_SPEED * deltaMs, dy: axis(point.y, viewport.height) * EDGE_SPEED * deltaMs };
}
