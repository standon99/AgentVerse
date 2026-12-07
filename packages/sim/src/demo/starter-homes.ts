import type { Point } from '../core/geometry.js';
import type { World } from '../world.js';
import { distance, tiles } from './clear-village.js';
import { beside, key, type StarterBuilder } from './starter-builder.js';
import { garden } from './starter-fields.js';
import { buildPlot, door, nearby, type Plot } from './starter-plots.js';
import { animal, prop, type StarterProps } from './starter-props.js';
import { offset, yardTile } from './starter-site.js';
import { isOnDoorstep, sitingView } from '../building/siting.js';
import type { Crossing } from './starter-water.js';

export const defaultHomes = ['cottage', 'house', 'courtyard_house', 'townhouse', 'hut'] as const;

export function homeTypes(world: World, wanted: readonly string[]): string[] {
  const available = [...new Set(wanted)].filter((id) => world.placeables.get(id) !== undefined);
  const cottage = wanted.includes('cottage') ? 'cottage' : wanted[0]?.startsWith('custom:') ? wanted[0] : undefined;
  const last = wanted.at(-1);
  const hut = wanted.includes('hut') ? 'hut' : last?.startsWith('custom:') ? last : undefined;
  const repeats = [...new Set([cottage, hut])].filter((id): id is string => id !== undefined && available.includes(id));
  if (available.length === 0) return [];
  if (repeats.length === 0) repeats.push(available[0]!);
  return [...available, ...Array.from({ length: Math.max(0, 6 - available.length) },
    (_, i) => repeats[i % repeats.length]!)].slice(0, 6);
}

const separation = (a: Point, b: Point): number => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

function goodNeighbours(homes: readonly Plot[]): boolean {
  return homes.every((home) => {
    const others = homes.filter((p) => p !== home);
    const close = others.filter((p) => separation(p, home) <= 36);
    if (close.some((p, i) => close.slice(i + 1).some((q) => separation(p, q) <= 36))) return false;
    const different = Math.min(...others.filter((p) => p.id !== home.id).map((p) => separation(p, home)));
    return others.every((p) => p.id !== home.id || separation(p, home) > different);
  });
}

const spokes = [
  [10, 0], [10, 3], [8, 6], [6, 8], [3, 10], [0, 10], [-3, 10], [-6, 8], [-8, 6], [-10, 3],
  [-10, 0], [-10, -3], [-8, -6], [-6, -8], [-3, -10], [0, -10], [3, -10], [6, -8], [8, -6], [10, -3],
] as const;

function stockHomes(builder: StarterBuilder, centreId: string, hutId: string, goal: Point, farm: Point,
  crossing?: Crossing): Plot[] | undefined {
  const hut = builder.world.placeables.get(hutId)!.footprint;
  const ordinary = [...nearby(goal, 4), ...nearby(offset(builder.square, -6, 3), 5), ...nearby(goal, 8)];
  const across = crossing?.direction.x === 1 ? nearby(offset(crossing.far, -1, 5), 3) : [];
  const farmCentres = crossing ? [...nearby(goal, 4), ...across, ...nearby(offset(builder.square, -5, -3), 5)] : [];
  const centres = new Map(farmCentres.concat(ordinary).map((p) => [key(p), p]));
  const openHut = new Map<string, boolean>();
  const fits = (p: Point): boolean => {
    const location = key(p);
    if (!openHut.has(location)) openHut.set(location, builder.canStand(hutId, p));
    return openHut.get(location)!;
  };
  const oppositeBank = (p: Point): boolean => crossing !== undefined && distance(p, farm) <= 9 &&
    (p.x - crossing.far.x) * crossing.direction.x + (p.y - crossing.far.y) * crossing.direction.y >= -1;
  let inland: StarterBuilder | undefined;
  let inlandPlots: Plot[] | undefined;
  let farmAttempts = 0;
  for (const centre of centres.values()) {
    if (inland && farmAttempts >= 128) break;
    if (!builder.canStand(centreId, centre)) continue;
    const central = { ...centre, ...builder.world.placeables.get(centreId)!.footprint, id: centreId };
    for (const radius of [9, 11, 13, 8, 15, 17]) for (const start of [0, 2, 1, 3]) {
      const goals = Array.from({ length: 5 }, (_, i) => {
        const [x, y] = spokes[start + 4 * i]!;
        return offset(centre, Math.round(x * radius / 10), Math.round(y * radius / 10));
      }).sort((a, b) => distance(a, farm) - distance(b, farm));
      const choices = goals.map((p, i) => nearby(p, 3).filter((q) =>
        fits(q) && (i > 0 || inland === undefined || oppositeBank(q))).sort((a, b) =>
        i === 0 ? Number(oppositeBank(b)) - Number(oppositeBank(a)) : 0));
      if (choices.some((options) => options.length === 0)) continue;
      let attempts = 0;
      const choose = (plots: readonly Plot[]): Plot[] | undefined => {
        if (attempts >= 8 || (inland && farmAttempts >= 128)) return undefined;
        if (plots.length === 6) {
          if (new Set(plots.map((p) => p.y)).size < 4) return undefined;
          attempts++;
          if (inland) farmAttempts++;
          const trial = builder.fork();
          for (const [index, plot] of plots.entries()) {
            if (buildPlot(trial, plot.id, [plot], 19, undefined, plots.slice(index + 1)) === undefined) return undefined;
          }
          if (!crossing || oppositeBank(plots[1]!)) {
            builder.adopt(trial);
            return [...plots];
          }
          if (!inland) {
            inland = trial;
            inlandPlots = [...plots];
          }
          return undefined;
        }
        for (const point of choices[plots.length - 1]!) {
          const plot = { ...point, ...hut, id: hutId };
          if (!goodNeighbours([...plots, plot])) continue;
          const result = choose([...plots, plot]);
          if (result) return result;
        }
        return undefined;
      };
      const plots = choose([central]);
      if (plots) return plots;
    }
  }
  if (inland) builder.adopt(inland);
  return inlandPlots;
}

export function linkYards(builder: StarterBuilder, homes: readonly Plot[]): void {
  const pairs = homes.flatMap((p, i) => homes.slice(i + 1).map((q) => [p, q] as const))
    .sort(([a, b], [c, d]) => distance(a, b) - distance(c, d));
  for (const [from, to] of pairs) {
    const start = door(from);
    const end = door(to);
    const origins = nearby(start, 2).filter((p) => builder.roads.has(key(p)));
    const destinations = nearby(end, 2).filter((p) => builder.roads.has(key(p)));
    for (const origin of origins) for (const destination of destinations) {
      const reserved = new Set([...builder.roads.keys()].filter((p) => p !== key(origin)));
      for (const target of beside(destination)) {
        if (builder.roads.has(key(target)) || target.y < end.y) continue;
        const path = builder.connect(target, 9, reserved, true, false, [origin]);
        if (!path || path.length < 3) continue;
        builder.ground('dirt', path);
        return;
      }
    }
  }
  builder.skip('dirt', 'no short footpath between separate home lanes');
}

export function buildHomes(builder: StarterBuilder, wanted: readonly string[], crossing: Crossing | undefined): Plot[] {
  const types = homeTypes(builder.world, wanted);
  // Place the townhouse first so the smaller stock catalogue can spread its huts around it.
  const townhouse = wanted.includes('townhouse') ? 'townhouse' : wanted[3];
  const ordered = types.slice().sort((a, b) => Number(b === townhouse) - Number(a === townhouse));
  const at = (x: number, y: number): Point => offset(builder.square, x, y);
  const farm = crossing ? offset(crossing.far, crossing.direction.x * 3 + 2, crossing.direction.y * 3 - 2) : at(13, -5);
  const goals = [at(5, 6), farm, at(-10, -4), at(-10, 5), at(0, 13), at(2, -7)];
  if (ordered[0] !== ordered[1] && ordered.slice(1).every((id) => id === ordered[1]) && ordered.length === 6) {
    const fieldCrossing = crossing && crossing.near.y >= builder.square.y - 3 ? crossing : undefined;
    const stock = stockHomes(builder, ordered[0]!, ordered[1]!, goals[0]!, farm, fieldCrossing);
    if (stock) return stock;
  }
  const homes: Plot[] = [];
  for (const [index, id] of ordered.entries()) {
    const elsewhere = [...goals.slice(index + 1), ...goals.slice(1, index)];
    const choices = [...nearby(goals[index]!, 6), ...elsewhere.flatMap((p) => nearby(p, 5)),
      ...nearby(goals[index]!, 17)];
    const allowed = (plot: Plot): boolean => {
      if (!goodNeighbours([...homes, plot])) return false;
      if (homes.some((p) => Math.abs(p.y - plot.y) < 2 && Math.abs(p.x - plot.x) < 6)) return false;
      const rows = new Set(homes.map((p) => p.y));
      return !rows.has(plot.y) || rows.size + ordered.length - index - 1 >= 4;
    };
    const plot = buildPlot(builder, id, choices, 12, allowed);
    if (plot) homes.push(plot);
  }
  return homes;
}

export function furnishHomes(builder: StarterBuilder, homes: readonly Plot[], props: StarterProps): void {
  const recipes = [
    ['bench', 'flowers', 'bush'], ['hay_bale', 'tree', 'fence'], ['tree', 'flowers', 'bench'],
    ['bush', 'fence', 'flowers'], ['hay_bale', 'bush', 'tree'], ['bench', 'fence', 'bush'],
  ];
  for (const [index, plot] of homes.entries()) {
    const side = index % 2 === 0 ? -1 : 1;
    const edge = offset(plot, side < 0 ? -1 : plot.w, 0);
    const yard = offset(edge, 0, plot.h - 1);
    const recipesForHome = recipes[index]!;
    recipesForHome.forEach((id, i) => {
      if (id !== 'fence') prop(builder, id, offset(edge, 0, i - 1), 2);
      else {
        yardFence(builder, offset(edge, side, 1), side);
      }
    });
    if (index !== 2 && index !== 5) {
      const width = index === 3 ? 3 : 2;
      const start = offset(yard, side < 0 ? -width : 1, 0);
      const other = offset(plot, side < 0 ? plot.w + 1 : -width - 1, plot.h - 1);
      garden(builder, [...nearby(start, 3), ...nearby(other, 2)], width);
    }
    if (index === 1 || index === 4) prop(builder, props.woodpile, yard, 1);
  }
  const home = homes[0];
  if (home) {
    const well = prop(builder, 'well', offset(door(home), 2, 2), 4);
    if (well) {
      builder.ground('dirt', tiles(offset(well, -1, 0), 3, 2));
      prop(builder, 'bench', offset(well, -1, 1));
      prop(builder, 'lamp_post', offset(well, 1, 1));
    }
  }
}

export function placeChickens(builder: StarterBuilder, homes: readonly Plot[], field?: Point): void {
  const farmer = field ? homes.slice(1).sort((a, b) => distance(a, field) - distance(b, field))[0] : homes[1];
  if (farmer) {
    animal(builder, 'chicken', offset(farmer, -1, 0), 3);
    animal(builder, 'chicken', offset(farmer, farmer.w, 1), 3);
    animal(builder, 'chicken', offset(door(farmer), 1, 1), 3);
  }
}

function yardFence(builder: StarterBuilder, at: Point, side: number): void {
  const { world } = builder;
  const view = sitingView(world.map, world.kinds);
  for (const corner of nearby(at, 2)) {
    const fence = [corner, offset(corner, side, 0), offset(corner, 0, 1)];
    if (!fence.every((p) => yardTile(world, p) && world.map.featureAt(p.x, p.y) === undefined &&
      !['road', 'dirt', 'tilled_soil'].includes(world.map.groundAt(p.x, p.y)) &&
      !isOnDoorstep(view, null, p.x, p.y))) continue;
    for (const point of fence) builder.edit('fence', point);
    return;
  }
  builder.skip('fence', 'no three clear tiles for a yard corner');
  prop(builder, 'flowers', at, 2);
}

