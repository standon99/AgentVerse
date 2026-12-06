/** A tree's picture and sort line in world pixels. */
export interface Cover {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly sortY: number;
}

/** Checks whether the canopy overlaps enough of a villager standing behind it. */
export function hidesVillager(cover: Cover, feet: { x: number; y: number }): boolean {
  return feet.y < cover.sortY
    && Math.min(cover.right, feet.x + 10) - Math.max(cover.left, feet.x - 10) >= 6
    && Math.min(cover.bottom - 20, feet.y) - Math.max(cover.top, feet.y - 44) >= 6;
}

/** Moves toward the target at a fixed rate and stops there. */
export function approach(current: number, target: number, deltaMs: number, perMs: number): number {
  const step = deltaMs * perMs;
  return current < target ? Math.min(current + step, target) : Math.max(current - step, target);
}
