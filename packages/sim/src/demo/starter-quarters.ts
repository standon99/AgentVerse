import type { Point } from '../core/geometry.js';
import { distance } from './clear-village.js';
import type { StarterBuilder } from './starter-builder.js';
import { buildPlot, door, nearby, type Plot } from './starter-plots.js';
import { animal, cargo, prop, type StarterProps } from './starter-props.js';
import { offset } from './starter-site.js';
import type { Crossing } from './starter-water.js';

export function buildQuarters(builder: StarterBuilder): Plot[] {
  const at = (x: number, y: number): Point => offset(builder.square, x, y);
  const targets = [
    ['tavern', -8, -2], ['shop', 7, 0], ['storehouse', 0, 7],
    ['workshop', 4, 11], ['quarry', -7, 12], ['mine', -3, 15],
  ] as const;
  const plots: Plot[] = [];
  for (const [id, x, y] of targets) {
    const choices = [...nearby(at(x, y), 5), ...nearby(at(x, y), 12)];
    const allowed = (p: Plot): boolean => plots.every((q) => q.y !== p.y);
    const plot = buildPlot(builder, id, choices, 10, allowed);
    if (plot) plots.push(plot);
  }
  return plots;
}

export function buildLandmarks(builder: StarterBuilder, crossing: Crossing | undefined): void {
  const { square, world } = builder;
  for (const [id, target] of [
    ['watchtower', crossing ? offset(crossing.near, 2, -4) : offset(square, 10, -5)],
    ['stone_keep', offset(square, -13, -6)],
  ] as const) {
    const options = nearby(target, 13).sort((a, b) =>
      (distance(a, target) - distance(b, target)) * 2 -
      (world.map.elevationAt(a.x, a.y) - world.map.elevationAt(b.x, b.y)) * 4);
    buildPlot(builder, id, options, 12);
  }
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
      prop(builder, 'signpost', right);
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
    } else if (plot.id === 'workshop') {
      prop(builder, props.woodpile, right);
      prop(builder, 'bench', left);
      prop(builder, 'fence', offset(left, 0, -1));
    } else {
      prop(builder, 'fence', left);
      prop(builder, 'fence', offset(left, 0, -1));
      prop(builder, 'lamp_post', right);
    }
    if (['tavern', 'shop', 'storehouse'].includes(plot.id)) prop(builder, 'lamp_post', offset(left, 0, 1));
  }
}
