// Stable tile choices and timing for the water shimmer strips.
export type ShimmerKind = 'glint' | 'wave';

const SHIMMER_STRIPS = {
  glint: { width: 12, height: 6, frames: 6, frameMs: 200 },
  wave: { width: 20, height: 5, frames: 6, frameMs: 240 },
};

export function tileHash(x: number, y: number): number {
  let hash = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77);
  hash = Math.imul(hash ^ (hash >>> 16), 0x7feb352d);
  hash = Math.imul(hash ^ (hash >>> 15), 0x846ca68b);
  return (hash ^ (hash >>> 16)) >>> 0;
}

export function shimmerKind(x: number, y: number): ShimmerKind | null {
  const choice = tileHash(x, y) % 24;
  if (choice < 8) return 'glint';
  if (choice < 11) return 'wave';
  return null;
}

export function shimmerOffset(x: number, y: number, kind: ShimmerKind): { x: number; y: number } {
  const hash = tileHash(x, y);
  const { width, height } = SHIMMER_STRIPS[kind];
  return { x: ((hash >>> 8) & 255) % (21 - width) + 6, y: ((hash >>> 16) & 255) % (21 - height) + 6 };
}

export function shimmerFrame(timeMs: number, x: number, y: number, kind: ShimmerKind, calm: number): number {
  const hash = tileHash(x, y);
  if ((hash >>> 24) / 256 >= calm) return -1;
  const { frames, frameMs } = SHIMMER_STRIPS[kind];
  const duration = frames * frameMs;
  const cycle = duration + 1500 + (hash % 3001);
  const phase = (hash >>> 13) % cycle;
  const elapsed = ((timeMs + phase) % cycle + cycle) % cycle;
  return elapsed < duration ? Math.floor(elapsed / frameMs) : -1;
}

export function shimmerCalm(weather: string): number {
  switch (weather) {
    case 'cloudy': return 0.6;
    case 'rain':
    case 'fog': return 0.3;
    case 'storm': return 0.15;
    default: return 1;
  }
}

interface WaterTiles {
  waterAt(x: number, y: number): number;
  featureAt(x: number, y: number): unknown;
}

/**
 * Water with water on at least two sides and nothing standing in it: a pond, and the run of a river
 * even when it is one tile wide, but not a single puddle or the dead end of a stream. A glint is
 * drawn six pixels inside its tile, clear of the bank's edge.
 */
export function isOpenWater(tiles: WaterTiles, x: number, y: number): boolean {
  if (tiles.waterAt(x, y) < 1 || tiles.featureAt(x, y)) return false;
  const wet = [[-1, 0], [1, 0], [0, -1], [0, 1]].filter(([dx, dy]) => tiles.waterAt(x + (dx as number), y + (dy as number)) >= 1).length;
  return wet >= 2;
}
