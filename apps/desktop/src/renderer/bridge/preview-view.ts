import type { TilePoint } from '@agentverse/protocol';

/**
 * `?at=x,y` in the browser preview: the tile the view starts centred on, instead of the middle of
 * the village. For looking at one spot (a dam, a field) without panning to it.
 */
export function parseStartView(search: string): TilePoint | undefined {
  const match = /^(\d{1,4}),(\d{1,4})$/.exec(new URLSearchParams(search).get('at') ?? '');
  return match ? { x: Number(match[1]), y: Number(match[2]) } : undefined;
}
