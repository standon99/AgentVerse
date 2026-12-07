import type { Point } from '../core/geometry.js';
import { distance } from './clear-village.js';
import type { StarterBuilder } from './starter-builder.js';
import { buildPlot, door, nearby, type Plot } from './starter-plots.js';
import { animal, cargo, prop, type StarterProps } from './starter-props.js';
import { picture } from './starter-spacing.js';
import { offset } from './starter-site.js';
import type { Crossing } from './starter-water.js';

const trades = new Set(['storehouse', 'workshop', 'quarry', 'mine']);

export function buildQuarters(builder: StarterBuilder): Plot[] {
  const at = (x: number, y: number): Point => offset(builder.square, x, y);
  const targets = [
    ['tavern', -8, -2], ['shop', 7, 0], ['storehouse', 2, 11],
    ['workshop', 9, 14], ['quarry', -9, 12], ['mine', -3, 17],
  ] as const;
  const plots: Plot[] = [];
  for (const [id, x, y] of targets) {
    const choices = nearby(at(x, y), trades.has(id) ? 23 : 12);
    const allowed = (p: Plot): boolean => plots.every((q) => q.y !== p.y) &&
      (!trades.has(id) || picture(builder.world, id, p)[0]!.y >= builder.square.y + 8);
    const plot = buildPlot(builder, id, choices, trades.has(id) ? 21 : 15, allowed);
    if (plot) plots.push(plot);
  }
  return plots;
}

/**
 * The library, on its own plot near the square. Built after the homes, so it only
 * takes room nothing else needed; on a crowded map any free plot near the square will do.
 */
export function buildLibrary(builder: StarterBuilder): Plot | undefined {
  const { square } = builder;
  return buildPlot(builder, 'library', [...nearby(offset(square, 9, -6), 14), ...nearby(square, 30)], 19);
}

export function buildKeep(builder: StarterBuilder): void {
  const target = offset(builder.square, -15, -6);
  const options = nearby(target, 22);
  buildPlot(builder, 'stone_keep', options, 23);
}

export function buildWatchtower(builder: StarterBuilder, crossing: Crossing | undefined): void {
  const { square, world } = builder;
  const target = crossing ? offset(crossing.near, 2, -4) : offset(square, 10, -5);
  const options = nearby(target, 21).sort((a, b) =>
    (distance(a, target) - distance(b, target)) * 2 -
    (world.map.elevationAt(a.x, a.y) - world.map.elevationAt(b.x, b.y)) * 4);
  // On a crowded map any free plot near the square will do.
  buildPlot(builder, 'watchtower', [...options, ...nearby(square, 32)], 19);
}

export function furnishQuarters(builder: StarterBuilder, plots: readonly Plot[], props: StarterProps): void {
  for (const plot of plots) {
    const entry = door(plot);
    const left = offset(plot, -1, plot.h);
    const right = offset(plot, plot.w, plot.h);
    if (plot.id === 'mine') {
      const path = builder.connect(left, 8, new Set(), true, false);
      if (path) builder.ground('dirt', path);
      else builder.skip('dirt', 'no dry footpath to the mine');
      prop(builder, 'hay_bale', offset(right, 1, -1));
    } else if (plot.id === 'tavern') {
      const apron = [offset(entry, 0, 1), offset(entry, 1, 1), offset(entry, 1, 0)];
      if (builder.canPave(apron)) builder.road(apron);
      prop(builder, 'bench', offset(left, -1, 1));
      prop(builder, 'cart', offset(right, 0, 1), 4);
      prop(builder, props.flower_planter, left, 1);
      prop(builder, props.flower_planter, right, 1);
      cargo(builder, props, offset(right, 1, 2));
      animal(builder, 'cat', offset(left, -1, 0));
    } else if (plot.id === 'shop') {
      prop(builder, 'market_stall', right);
      prop(builder, 'bench', offset(left, 0, 1));
      cargo(builder, props, offset(right, 1, 1), true);
    } else if (plot.id === 'storehouse') {
      prop(builder, 'hay_bale', left);
      prop(builder, 'hay_bale', offset(left, -1, 0));
      cargo(builder, props, right, true);
    } else if (plot.id === 'library') {
      prop(builder, 'bench', left);
      prop(builder, props.flower_planter, right, 1);
    } else if (plot.id === 'workshop') {
      prop(builder, props.woodpile, right);
      prop(builder, 'bench', left);
      prop(builder, 'fence', offset(left, 0, -1));
    } else {
      prop(builder, 'fence', left);
      prop(builder, 'fence', offset(left, 0, -1));
    }
  }
}
