import type { TilePoint } from '@agentverse/protocol';
import { feetPixel, TILE_PX, type Vec2 } from './world-geometry.js';

const SEAT_MS = 200;

export function benchSeat(feature: TilePoint & { readonly w?: number; readonly h?: number }, stand: Vec2, index: number, propDepth?: number): { offset: Vec2; depth: number } {
  const row = feature.y + (feature.h ?? 1) - 1;
  const seat = feetPixel(feature.x + Math.min(Math.max(0, index), (feature.w ?? 1) - 1), row);
  return { offset: { x: seat.x - stand.x, y: seat.y + 2 - stand.y }, depth: (propDepth ?? row * TILE_PX + 27) + 1 };
}

export interface SeatSlide {
  readonly from: Vec2;
  readonly to: Vec2;
  readonly startMs: number;
  readonly depth: number;
}

export function slideSeat(previous: SeatSlide | undefined, seat: ReturnType<typeof benchSeat> | undefined, now: number): SeatSlide | undefined {
  const to = seat?.offset ?? { x: 0, y: 0 };
  if (previous === undefined && seat === undefined) return undefined;
  if (previous && previous.to.x === to.x && previous.to.y === to.y && (seat === undefined || seat.depth === previous.depth)) return previous;
  return { from: previous ? seatOffset(previous, now) : { x: 0, y: 0 }, to, startMs: now, depth: seat?.depth ?? previous?.depth ?? 0 };
}

export function seatOffset(slide: SeatSlide, now: number): Vec2 {
  const progress = Math.max(0, Math.min(1, (now - slide.startMs) / SEAT_MS));
  const weight = progress * progress * (3 - 2 * progress);
  return { x: slide.from.x + (slide.to.x - slide.from.x) * weight, y: slide.from.y + (slide.to.y - slide.from.y) * weight };
}
