import { isRoadNode, World, type PlacementRequest, type Point } from '@agent-village/sim';

type Placement = Omit<PlacementRequest, 'source'>;

/** Builds the preview town and leaves one hut part built. */
export function buildTown(world: World): World {
  return buildTownLayout(world).world;
}

export function buildTownLayout(world: World): { world: World; main: readonly Point[]; nodes: readonly Point[] } {
  const { x: cx, y: cy } = world.snapshot().start;
  const at = (dx: number, dy: number): Point => ({ x: cx + dx, y: cy + dy });
  const place = (request: Placement) => world.place({ ...request, source: 'user' });
  const placeNear = (placeable: string, near: Point, size?: PlacementRequest['size']): Point | undefined => {
    const result = place({ placeable, near, ...(size ? { size } : {}) });
    if (!result.accepted) return undefined;
    world.completeConstructionNow(result.placementId);
    return result.tiles[0];
  };

  // Finish each street so the next route can join and reuse it.
  const main = street(world, at(-16, 1), at(16, 1));
  const mainAt = (dx: number): Point => nearestStreetTile(main, at(dx, 1));
  const laneStart = nearestStreetTile(main.filter(({ x, y }) => world.map.groundAt(x, y) === 'road'), at(0, 1));
  const lane = street(world, laneStart, at(0, 13));
  const backStart = nearestStreetTile([laneStart, ...lane].filter(({ x, y }) => world.map.groundAt(x, y) === 'road'), at(0, 8));
  const back = street(world, backStart, at(-10, 8));
  const nodes = [...main, ...lane, ...back].filter((p) => isRoadNode(world.map, p.x, p.y));

  placeNear('town_hall', mainAt(-2));
  for (const dx of [-12, -8, 6, 10]) placeNear('hut', mainAt(dx));
  placeNear('storehouse', mainAt(13));
  placeNear('well', at(3, 3));
  placeNear('market_stall', mainAt(-4));
  placeNear('market_stall', mainAt(6));
  for (const point of main.filter((_, index) => index % 4 === 0)) placeNear('lamp_post', point);

  // A fenced farm to the north-east and a walled one to the south-west, each with its gate.
  const field = placeNear('farm_plot', at(9, -9), { w: 6, h: 4 });
  if (field) place({ placeable: 'fence', around: { x0: field.x - 1, y0: field.y - 1, x1: field.x + 6, y1: field.y + 4 } });
  const yard = placeNear('farm_plot', at(-11, 4), { w: 4, h: 3 });
  if (yard) place({ placeable: 'wall', around: { x0: yard.x - 1, y0: yard.y - 1, x1: yard.x + 4, y1: yard.y + 3 } });

  world.completeConstructionNow();

  // Sow both fields in rows of different ages, as a week of farming would leave them.
  const mode = world.mode;
  world.setMode('creative');
  const stages = ['crop_seedling', 'crop_growing', 'crop_ripe'] as const;
  for (const [plot, w, h] of [[field, 6, 4], [yard, 4, 3]] as const) {
    if (!plot) continue;
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        if (world.map.groundAt(plot.x + dx, plot.y + dy) !== 'tilled_soil' || world.map.featureAt(plot.x + dx, plot.y + dy)) continue;
        world.applyUserEdit({ type: 'placeFeature', x: plot.x + dx, y: plot.y + dy, kind: stages[(dx + dy * 2) % 3] ?? 'crop_ripe' });
      }
    }
  }

  world.setMode(mode);

  // One building site in progress: a hut, materials all in and the work well under way.
  const site = world.place({ placeable: 'hut', near: mainAt(-16), source: 'director' });
  return { world: site.accepted ? withSiteProgress(world, 0.45) : world, main, nodes };
}

/** Shorten a street if its route would double back across a narrow strip of land. */
function street(world: World, from: Point, to: Point): readonly Point[] {
  const dx = Math.sign(to.x - from.x);
  const dy = Math.sign(to.y - from.y);
  const length = Math.max(Math.abs(to.x - from.x), Math.abs(to.y - from.y));
  for (let trim = 0; trim < length; trim++) {
    const end = { x: to.x - Math.min(trim, Math.abs(to.x - from.x)) * dx, y: to.y - Math.min(trim, Math.abs(to.y - from.y)) * dy };
    const request = { placeable: 'road', from, to: end, source: 'user' } as const;
    const preview = world.previewPlacement(request);
    if (!preview.ok || doublesBack(world, preview.tiles, preview.tileKinds)) continue;
    const result = world.place(request);
    if (!result.accepted) continue;
    world.completeConstructionNow(result.placementId);
    return result.tiles;
  }
  return [];
}

function doublesBack(world: World, tiles: readonly Point[], kinds: readonly string[]): boolean {
  const proposed = new Set(tiles.flatMap(({ x, y }, i) => kinds[i] === 'road' ? [`${x},${y}`] : []));
  const road = (x: number, y: number): boolean => (world.map.inBounds(x, y) && world.map.groundAt(x, y) === 'road') || proposed.has(`${x},${y}`);
  const sides = [{ dx: 0, dy: -1 }, { dx: 0, dy: 1 }, { dx: -1, dy: 0 }, { dx: 1, dy: 0 }];
  return tiles.some(({ x, y }, i) => kinds[i] === 'road' && sides.some(({ dx, dy }) => {
    const betweenX = x + dx;
    const betweenY = y + dy;
    return road(x + 2 * dx, y + 2 * dy) &&
      !road(betweenX, betweenY) &&
      world.map.waterAt(betweenX, betweenY) === 0 &&
      world.map.featureAt(betweenX, betweenY)?.kind !== 'bridge';
  }));
}

export function nearestStreetTile(street: readonly Point[], wanted: Point): Point {
  let best = wanted;
  let distance = Infinity;
  for (const point of street) {
    const next = Math.abs(point.x - wanted.x) + Math.abs(point.y - wanted.y);
    if (next < distance) {
      best = point;
      distance = next;
    }
  }
  return best;
}

/**
 * Sets every open site to have its materials and `done` of its work finished. The snapshot is
 * the only way into a world's state, so the world is restored from an edited one.
 */
function withSiteProgress(world: World, done: number): World {
  const snapshot = world.snapshot();
  const edited = {
    ...snapshot,
    features: snapshot.features.map((f) =>
      f.site
        ? { ...f, site: { ...f.site, delivered: { ...f.site.needs }, workLeftMs: Math.round(f.site.workTotalMs * (1 - done)) } }
        : f,
    ),
  };
  return World.restore(JSON.parse(JSON.stringify(edited)));
}
