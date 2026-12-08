/** Seats are assigned from left to right along a south-facing seat's footprint. */
export function firstFreeSeat(width: number, occupied: ReadonlySet<number>): number | undefined {
  return Array.from({ length: width }, (_, index) => index).find((index) => !occupied.has(index));
}
