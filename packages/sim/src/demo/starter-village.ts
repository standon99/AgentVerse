import type { Point } from '../core/geometry.js';
import { isOnDoorstep, isRoadOrBridge, sitingView } from '../building/siting.js';
import type { World } from '../world.js';
import { treeRoomView, whatTreeWouldCover } from '../world/tree-room.js';
import { distance, RESERVED_STOCK, tiles } from './clear-village.js';
import { beside, key, StarterBuilder, type StarterPlacement, type StarterSkip } from './starter-builder.js';
import { findStarterSite, local, streetBuildings, streetTiles, yardTile, type StarterSite } from './starter-site.js';
import { buildDam, buildFarm, crossStream, decorateWater, type Crossing } from './starter-water.js';

export interface StarterVillageReport {
  readonly world: World;
  readonly square: Point | null;
  readonly placed: readonly StarterPlacement[];
  readonly skipped: readonly StarterSkip[];
}

/** Plans and finishes a village on a copy of the supplied map. */
export function buildStarterVillage(source: World): StarterVillageReport {
  const world = source.fork();
  const site = findStarterSite(world);
  if (site === undefined) {
    const skipped = world.placeables.all().filter((entry) => entry.id !== 'wall' && entry.id !== 'great_dam' &&
      (entry.category !== 'animals' || entry.id === 'duck'))
      .map(({ id }) => ({ id, reason: 'no dry site fits the main street and square' }));
    return { world, square: null, placed: [], skipped };
  }
  const builder = new StarterBuilder(world, site.square);
  const mode = world.mode;
  world.setMode('creative');
  try {
    builder.road(streetTiles(site));
    settleSquare(builder);
    for (const { id, offset, row } of streetBuildings(site)) {
      const { w, h } = world.placeables.get(id)!.footprint;
      const offsets = site.compactSpan === undefined
        ? [offset, offset + 1, offset - 1, offset + 2, offset - 2]
        : Array.from({ length: site.compactSpan[1] - site.compactSpan[0] + 1 }, (_, index) => site.compactSpan![0] + index)
          .sort((a, b) => Math.abs(a - offset) - Math.abs(b - offset));
      const options = offsets.map((column) => local(site, column, row - h, w))
        .filter((at) => tiles({ x: at.x, y: site.square.y + row }, w).every((p) => builder.roads.has(key(p))));
      builder.stand(id, options, 'no clear plot and doorstep along its part of the main street');
    }
    decorateSquare(builder, site);
    const crossing = crossStream(builder);
    const lookout = crossing?.near ?? local(site, 4, 3);
    placeLandmark(builder, 'watchtower', lookout, site);
    placeLandmark(builder, 'stone_keep', local(site, -13, -6), site);
    const lake = buildDam(builder, crossing);
    buildFarm(builder);
    furnishStreets(builder, site, crossing);
    decorateWater(builder, lake);
    builder.shadeClear();
    plantBeds(builder, site);
    for (const definition of world.placeables.all()) {
      if (definition.custom && !builder.placed.some(({ id }) => id === definition.id)) {
        builder.skip(definition.id, 'no designated plot for this custom placeable');
      }
    }
  } finally {
    world.setMode(mode);
  }
  const snapshot = world.snapshot();
  const reserved = snapshot.stock[RESERVED_STOCK];
  const store = world.storehouses()[0];
  const finished = reserved === undefined || store === undefined ? world : world.fork({
    ...snapshot,
    stock: { [store.id]: reserved },
  });
  return { world: finished, square: site.square, placed: builder.placed, skipped: builder.skipped };
}

function settleSquare(builder: StarterBuilder): void {
  const { world, square } = builder;
  const positions = [...builder.roads.values()].sort((a, b) =>
    distance(a, { x: square.x, y: square.y + 1 }) - distance(b, { x: square.x, y: square.y + 1 }));
  for (const villager of world.villagers()) {
    world.holdVillager(villager.id);
    positions.some((p) => world.placeVillager(villager.id, p.x, p.y).ok);
    world.releaseVillager(villager.id);
  }
}

function placeLandmark(builder: StarterBuilder, id: 'stone_keep' | 'watchtower', wanted: Point, site: StarterSite): void {
  const { world, square } = builder;
  const { w, h } = world.placeables.get(id)!.footprint;
  const rise = id === 'watchtower' ? 5 : 4;
  const onEntrySide = (at: Point): boolean =>
    (at.x - square.x) * (wanted.x - square.x) + (at.y - square.y) * (wanted.y - square.y) >= 0;
  const candidates = tiles({ x: 2, y: 2 }, world.map.width - 4, world.map.height - 4).filter((at) => {
    const centre = { x: at.x + Math.floor(w / 2), y: at.y + Math.floor(h / 2) };
    return id === 'watchtower'
      ? Math.max(Math.abs(centre.x - square.x), Math.abs(centre.y - square.y)) <= 12
      : (centre.x - square.x) * site.direction <= -7 && distance(centre, wanted) <= 19;
  }).map((at) => ({
    at,
    score: distance(at, wanted) * (id === 'watchtower' ? 1 : 2) - world.map.elevationAt(at.x, at.y) * 3 +
      (id === 'watchtower' && !onEntrySide(at) ? 50 : 0),
  })).sort((a, b) => a.score - b.score);
  let reason = 'no clear elevated plot with a short road to its doorstep';
  for (const { at } of candidates) {
    if (!builder.canStand(id, at)) continue;
    const doorstep = tiles({ x: at.x, y: at.y + h }, w);
    if (!doorstep.every((p) => builder.roadable(p))) continue;
    const reserved = new Set(tiles({ x: at.x, y: at.y - rise }, w, h + rise).map(key));
    const path = builder.connect(doorstep[Math.floor(w / 2)]!, 13, reserved, true);
    if (path === undefined) continue;
    builder.clear([...tiles(at, w, h), ...doorstep]);
    const refusal = builder.place({ placeable: id, at });
    if (refusal !== undefined) {
      reason = refusal;
      continue;
    }
    builder.road(path);
    return;
  }
  builder.skip(id, reason);
}

function decorateSquare(builder: StarterBuilder, site: StarterSite): void {
  const { square } = site;
  const at = (dx: number, dy: number): Point => ({ x: square.x + dx, y: square.y + dy });
  builder.stand('well', [at(0, 2)]);
  builder.stand('fountain', [local(site, -2, 4, 2), at(-4, 2), at(3, 2), at(-1, 5)]);
  builder.stand('market_stall', [at(-4, 4), at(-5, 3), at(-3, 5), at(-5, 1), at(-3, 1), at(-5, 4), at(-6, 2)]);
  builder.stand('market_stall', [at(2, 4), at(3, 3), at(2, 5), at(4, 1), at(3, 1), at(4, 4), at(5, 2)]);
  builder.stand('statue', [at(0, 6), at(3, 2), at(-3, 2), at(5, 2)]);
  builder.stand('bench', [at(-3, 3), at(3, 3), at(-3, 2), at(3, 2), at(-3, 1), at(3, 1), at(4, 1), at(-5, 1)]);
  builder.stand('cart', [local(site, 8, 1, 2), local(site, 11, 1, 2), local(site, 6, 1, 2)]);
}

function furnishStreets(builder: StarterBuilder, site: StarterSite, crossing: Crossing | undefined): void {
  const { world, square } = builder;
  const view = sitingView(world.map, world.kinds);
  const road = (p: Point): boolean => isRoadOrBridge(view, p.x, p.y);
  const ends = [...builder.roads.values()].filter((p) => beside(p).filter(road).length === 1);
  const junctions = [...builder.roads.values()].filter((p) => beside(p).filter(road).length >= 3 && distance(p, square) > 4);
  const signs: Point[] = [];
  for (const p of [crossing?.far, local(site, 2, 0), ...ends, ...junctions]) {
    if (p === undefined || !road(p) || signs.some((sign) => distance(sign, p) <= 1)) continue;
    const verge = beside(p).filter((q) => !road(q));
    if (!verge.some((q) => builder.canStand('signpost', q))) {
      if (!isOnDoorstep(view, null, p.x, p.y) && world.map.featureAt(p.x, p.y) === undefined &&
          builder.edit('signpost', p)) signs.push(p);
      continue;
    }
    const sign = builder.stand('signpost', verge);
    if (sign !== undefined) signs.push(sign);
  }
  if (signs.length === 0) builder.skip('signpost', 'no dry verge at a road junction or end');
  const lamps: Point[] = [];
  const main = [...builder.roads.values()].filter((p) => p.y === square.y && distance(p, square) > 3)
    .sort((a, b) => a.x - b.x);
  const secondary = [...builder.roads.values()].filter((p) => p.y !== square.y && distance(p, square) > 3);
  const targets = [...main.filter((_, index) => index % 5 === 2), ...secondary.filter((_, index) => index % 5 === 2)];
  for (const [index, p] of targets.entries()) {
    const side = index % 2 === 0 ? 1 : -1;
    const options = [{ x: p.x, y: p.y + side }, { x: p.x + side, y: p.y }, ...beside(p)].filter((q) =>
      lamps.every((lamp) => Math.max(Math.abs(lamp.x - q.x), Math.abs(lamp.y - q.y)) >= 3) && builder.canStand('lamp_post', q));
    if (options.length === 0) continue;
    const lamp = builder.stand('lamp_post', options);
    if (lamp !== undefined) lamps.push(lamp);
  }
  if (lamps.length === 0) builder.skip('lamp_post', 'no free verge clear of doors');
}

function plantBeds(builder: StarterBuilder, site: StarterSite): void {
  const { world, square } = builder;
  const view = sitingView(world.map, world.kinds);
  const free = (p: Point): boolean => yardTile(world, p) && !builder.roads.has(key(p)) &&
    world.map.groundAt(p.x, p.y) !== 'tilled_soil' && !isOnDoorstep(view, null, p.x, p.y);
  for (const row of [-1, 1, 3]) {
    for (const [id, offset] of [['flowers', 3], ['bush', 4]] as const) {
      const pair = [-offset, offset].map((column) => ({ x: square.x + column, y: square.y + row }));
      if (!pair.every(free)) continue;
      builder.clear(pair);
      for (const point of pair) builder.edit(id, point);
    }
  }
  const treeView = treeRoomView(world.map, world.kinds);
  const end = -8 - (site.homes - 1) * 3;
  const planted: Point[] = [];
  for (const choices of [[local(site, -5, 5), local(site, 5, 5)], [local(site, end - 3, 1), local(site, end, -5)]]) {
    const spots = choices.flatMap((wanted) => tiles({ x: wanted.x - 4, y: wanted.y - 4 }, 9, 9)
      .sort((a, b) => distance(a, wanted) - distance(b, wanted)));
    const at = spots
      .find((p) => planted.every((tree) => distance(tree, p) >= 4) && free(p) && whatTreeWouldCover(treeView, p.x, p.y) === null);
    if (at === undefined) {
      builder.skip('tree', 'no dry shade-tree spot whose crown clears the street and buildings');
      continue;
    }
    planted.push(at);
    const tree = world.map.featureAt(at.x, at.y);
    if (tree?.kind === 'tree') builder.placed.push({ id: 'tree', tiles: [at] });
    else {
      builder.clear([at]);
      builder.edit('tree', at);
    }
  }
}