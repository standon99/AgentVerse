import type { Point } from '../core/geometry.js';
import { distance, tiles } from './clear-village.js';
import { key, type StarterBuilder } from './starter-builder.js';
import { picture } from './starter-spacing.js';
import { offset } from './starter-site.js';

export interface Plot extends Point {
  readonly id: string;
  readonly w: number;
  readonly h: number;
}

export function nearby(at: Point, radius: number): Point[] {
  return tiles(offset(at, -radius, -radius), radius * 2 + 1, radius * 2 + 1)
    .filter((p) => distance(at, p) <= radius).sort((a, b) => distance(at, a) - distance(at, b));
}

export function door(plot: Point & { w: number; h: number }): Point {
  return offset(plot, Math.floor(plot.w / 2), plot.h);
}

export function buildPlot(builder: StarterBuilder, id: string, candidates: readonly Point[], limit: number,
  allowed: (plot: Plot) => boolean = () => true, reservedPlots: readonly Plot[] = []): Plot | undefined {
  const def = builder.world.placeables.get(id);
  if (def === undefined) return undefined;
  const { w, h } = def.footprint;
  let reason = 'no clear plot with a connected doorstep in this quarter';
  for (const at of candidates) {
    const plot = { ...at, id, w, h };
    if (!allowed(plot) || !builder.canStand(id, at)) continue;
    const doorstep = tiles(offset(at, 0, h), w);
    if (!doorstep.every((p) => builder.roadable(p))) continue;
    const reserved = new Set([plot, ...reservedPlots].flatMap((p) => picture(builder.world, p.id, p)).map(key));
    const path = builder.connect(door(plot), limit, reserved, true);
    if (path === undefined) continue;
    builder.clear([...tiles(at, w, h), ...doorstep]);
    const refusal = builder.place({ placeable: id, at });
    if (refusal !== undefined) {
      reason = refusal;
      continue;
    }
    const approach = id === 'stone_keep' ? path.filter((p) => !builder.roads.has(key(p))) : [];
    builder.road(path);
    for (const p of approach) builder.keepApproach.add(key(p));
    return plot;
  }
  builder.skip(id, reason);
  return undefined;
}

