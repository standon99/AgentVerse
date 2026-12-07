import type { Point } from '../core/geometry.js';
import { distance, tiles } from './clear-village.js';
import { key, type StarterBuilder } from './starter-builder.js';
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

export function crowdedRow(builder: StarterBuilder, plot: Plot): boolean {
  const row = builder.placed.flatMap(({ id, tiles: points }) => {
    const def = builder.world.placeables.get(id);
    const kind = def && 'feature' in def.becomes ? builder.world.kinds.features.get(def.becomes.feature) : undefined;
    const at = points[0];
    return at?.y === plot.y && kind?.tags.some((tag) => ['building', 'quarry', 'mine', 'home'].includes(tag))
      ? [{ ...at, w: def!.footprint.w }] : [];
  }).concat(plot).sort((a, b) => a.x - b.x);
  return row.some((p, i) => row[i + 2] !== undefined && row[i + 1]!.x - p.x - p.w < 3 &&
    row[i + 2]!.x - row[i + 1]!.x - row[i + 1]!.w < 3);
}

export function buildPlot(builder: StarterBuilder, id: string, candidates: readonly Point[], limit: number,
  allowed: (plot: Plot) => boolean = () => true, reservedPlots: readonly Plot[] = []): Plot | undefined {
  const def = builder.world.placeables.get(id);
  if (def === undefined) return undefined;
  const { w, h } = def.footprint;
  const back = def.siting.find(({ rule }) => rule.type === 'back_clear')?.rule;
  const rise = back?.type === 'back_clear' ? back.rows : 0;
  let reason = 'no clear plot with a connected doorstep in this quarter';
  for (const at of candidates) {
    const plot = { ...at, id, w, h };
    if (!allowed(plot) || crowdedRow(builder, plot) || !builder.canStand(id, at)) continue;
    const doorstep = tiles(offset(at, 0, h), w);
    if (!doorstep.every((p) => builder.roadable(p))) continue;
    const reserved = new Set(tiles(offset(at, 0, -rise), w, h + rise).map(key));
    for (const other of reservedPlots) {
      const rule = builder.world.placeables.get(other.id)?.siting.find(({ rule }) => rule.type === 'back_clear')?.rule;
      const cover = rule?.type === 'back_clear' ? rule.rows : 0;
      for (const p of tiles(offset(other, 0, -cover), other.w, other.h + cover)) reserved.add(key(p));
    }
    const path = builder.connect(door(plot), limit, reserved, true);
    if (path === undefined) continue;
    builder.clear([...tiles(at, w, h), ...doorstep]);
    const refusal = builder.place({ placeable: id, at });
    if (refusal !== undefined) {
      reason = refusal;
      continue;
    }
    builder.road(path);
    return plot;
  }
  builder.skip(id, reason);
  return undefined;
}

