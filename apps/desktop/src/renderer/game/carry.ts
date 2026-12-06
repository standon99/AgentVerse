import type { TilePoint, VillagerId } from '@agent-village/protocol';
import { villagerBounds, type Vec2 } from './world-geometry.js';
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

/** A villager standing in the world, as the share target test sees it. */
export interface StandingVillager {
  readonly id: VillagerId;
  /** Where its feet are drawn, in world pixels. */
  readonly feet: Vec2;
  /** False until the villager has a place in the world; its feet mean nothing yet. */
  readonly placed: boolean;
}

/**
 * The villager a carried one is held over, if any: the pointer (in world pixels) is inside that
 * villager's body box. Never the carried villager itself; of several overlapping, the one drawn
 * in front (feet lowest on the screen) wins. Dropping on it shares context rather than just
 * putting the carried villager down.
 */
export function dropTargetAt(pointer: Vec2, villagers: Iterable<StandingVillager>, carriedId: VillagerId): VillagerId | undefined {
  let best: StandingVillager | undefined;
  for (const villager of villagers) {
    if (villager.id === carriedId || !villager.placed) continue;
    const box = villagerBounds(villager.feet);
    const inside = pointer.x >= box.minX && pointer.x <= box.maxX && pointer.y >= box.minY && pointer.y <= box.maxY;
    if (inside && (!best || villager.feet.y > best.feet.y)) best = villager;
  }
  return best?.id;
}

/** How many tiles out from the target to look for a free one to put the carried villager on. */
export const BESIDE_RINGS = 2;

/**
 * The free tile beside a target villager's tile that is nearest to `near` (where the hand is):
 * the ring of tiles touching the target first, then the next ring out, up to `rings`. Undefined
 * when none of them is free. `canStand` says whether the carried villager may be put on a tile.
 */
export function freeTileBeside(target: TilePoint, near: TilePoint, canStand: (tile: TilePoint) => boolean, rings = BESIDE_RINGS): TilePoint | undefined {
  for (let ring = 1; ring <= rings; ring++) {
    let best: TilePoint | undefined;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let dy = -ring; dy <= ring; dy++) {
      for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
        const tile = { x: target.x + dx, y: target.y + dy };
        if (!canStand(tile)) continue;
        const distance = (tile.x - near.x) ** 2 + (tile.y - near.y) ** 2;
        if (distance < bestDistance) {
          best = tile;
          bestDistance = distance;
        }
      }
    }
    if (best) return best;
  }
  return undefined;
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
