import type { DayPhaseName, WeatherName } from '@agentverse/protocol';

export const MAX_BUTTERFLIES = 24;
export const BUTTERFLY_COLOURS = ['white', 'yellow', 'blue'] as const;

export interface ButterflyGround {
  readonly width: number;
  readonly height: number;
  groundAt(x: number, y: number): string;
  waterAt(x: number, y: number): number;
  featureAt(x: number, y: number): { readonly kind: string } | undefined;
}

export interface ButterflyBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ButterflyHome {
  x: number;
  y: number;
  flower: boolean;
  random: number;
}

export function butterfliesFly(phase: DayPhaseName, weather: WeatherName): boolean {
  return phase === 'day' && (weather === 'clear' || weather === 'cloudy');
}

export function butterflySeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) hash = Math.imul(hash ^ seed.charCodeAt(i), 16777619);
  return hash;
}

function tileRandom(seed: number, x: number, y: number): number {
  let hash = seed ^ Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca77);
  hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
  hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
  return (hash ^ (hash >>> 16)) >>> 0;
}

export function butterflySlots(): ButterflyHome[] {
  return Array.from({ length: MAX_BUTTERFLIES }, () => ({ x: 0, y: 0, flower: false, random: 0 }));
}

/** Rank visible habitat by a stable coordinate seed, using the caller's existing slots. */
export function fillButterflyHomes(ground: ButterflyGround, bounds: ButterflyBounds, seed: number, cap: number, slots: ButterflyHome[]): number {
  const limit = Math.min(cap, slots.length);
  if (limit === 0) return 0;
  let eligible = 0;
  let used = 0;
  for (let y = Math.max(0, bounds.top); y < Math.min(ground.height, bounds.bottom); y++) {
    for (let x = Math.max(0, bounds.left); x < Math.min(ground.width, bounds.right); x++) {
      if (ground.waterAt(x, y) > 0) continue;
      const kind = ground.featureAt(x, y)?.kind;
      const flower = kind === 'flowers' || kind === 'flower_planter';
      if (!flower && kind !== 'crop_ripe' && kind !== 'crop_growing' &&
          (kind !== undefined || ground.groundAt(x, y) !== 'meadow')) continue;
      eligible++;
      const random = tileRandom(seed, x, y);
      if (used === limit && random >= slots[limit - 1]!.random) continue;
      const slot = slots[Math.min(used, limit - 1)]!;
      let index = Math.min(used, limit - 1);
      used = Math.min(used + 1, limit);
      while (index > 0 && random < slots[index - 1]!.random) {
        slots[index] = slots[index - 1]!;
        index--;
      }
      slots[index] = slot;
      slot.x = x;
      slot.y = y;
      slot.flower = flower;
      slot.random = random;
    }
  }
  return Math.min(limit, Math.round(eligible / 6));
}

