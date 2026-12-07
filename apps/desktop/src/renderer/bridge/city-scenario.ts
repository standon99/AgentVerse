import type { Point, World } from '@agent-village/sim';
import { buildTownLayout, nearestStreetTile } from './town-scenario.js';

/**
 * A town grown into a small city for the browser preview (`?scenario=city`): the town scenario
 * plus a square with a fountain and statue, an inn, a shop and two townhouses along the street,
 * a workshop, a watchtower by the bridge, a keep and a quarry, benches and signposts, a fenced pen
 * with sheep and a cow, hens by the farm with hay bales, a dog and a cat, ducks and a rowboat on
 * the pond, and a cart and a wagon. Everything goes through the simulation's own `place`, finished
 * at once; a piece the map has no room for is skipped with one line in the log.
 */

type Log = (line: string) => void;

export function buildCity(world: World, log: Log = (line) => console.info(line)): World {
  const { world: w, main, nodes } = buildTownLayout(world);
  const { x: cx, y: cy } = w.snapshot().start;
  const at = (dx: number, dy: number): Point => ({ x: cx + dx, y: cy + dy });
  const mainAt = (dx: number): Point => nearestStreetTile(main, at(dx, 1));

  const placeNear = (label: string, placeable: string, near: Point): Point | undefined => {
    const result = w.place({ placeable, near, source: 'user' });
    if (result.accepted) {
      w.completeConstructionNow(result.placementId);
      return result.tiles[0];
    }
    log(`City scenario: no room for ${label}, skipped.`);
    return undefined;
  };

  // The square, with its fountain and statue, and the seats round it.
  const square = at(2, 5);
  placeNear('the fountain', 'fountain', square);
  placeNear('the statue', 'statue', { x: square.x + 3, y: square.y - 1 });
  for (const [dx, dy] of [[-2, 1], [4, 3], [-2, 4]] as const) placeNear('a bench', 'bench', { x: square.x + dx, y: square.y + dy });

  // A fenced pen with a gate, holding sheep and a cow. It is laid out before the street's buildings, so none of them
  // ends up where the fence would cross its doorstep.
  const pen = placeNear('the pen ground', 'farm_plot', at(-6, 11));
  if (pen) {
    // The plot is only a clear, flat patch to measure from: the pen is fenced round it, the plot ground then put back to grass.
    const ring = { x0: pen.x - 1, y0: pen.y - 1, x1: pen.x + 4, y1: pen.y + 3 };
    const fenced = w.place({ placeable: 'fence', around: ring, source: 'user' });
    if (fenced.accepted) w.completeConstructionNow(fenced.placementId);
    else log('City scenario: no room for the pen fence, skipped.');
    for (let y = pen.y; y < pen.y + 3; y++) for (let x = pen.x; x < pen.x + 4; x++) w.applyUserEdit({ type: 'setGround', x, y, ground: 'grass' });
    for (const [species, dx, dy] of [['sheep', 0, 0], ['sheep', 2, 1], ['sheep', 3, 2], ['cow', 1, 2]] as const) placeNear(`a ${species}`, species, { x: pen.x + dx, y: pen.y + dy });
  } else {
    log('City scenario: no room for the pen, skipped.');
  }

  // Give the inn, shop, townhouses and workshop reference points along the main street.
  placeNear('the tavern', 'tavern', mainAt(-9));
  placeNear('the shop', 'shop', mainAt(-4));
  placeNear('a townhouse', 'townhouse', mainAt(4));
  placeNear('a townhouse', 'townhouse', mainAt(7));
  placeNear('the workshop', 'workshop', mainAt(10));

  // Signposts go up last along the street, so a building is never set down with a sign already on its doorstep.
  for (const dx of [0, 16]) {
    if (nodes.length > 0) placeNear('a signpost', 'signpost', nearestStreetTile(nodes, mainAt(dx)));
    else log('City scenario: no road junction or end for a signpost, skipped.');
  }

  // By the bridge (where the main street crosses the water), a watchtower.
  const bridge = [...w.features()].find((f) => f.kind === 'bridge');
  placeNear('the watchtower', 'watchtower', bridge ? { x: bridge.x + 3, y: bridge.y - 3 } : at(15, -3));

  // The keep and its quarry, off to the north-west.
  placeNear('the keep', 'stone_keep', at(-16, -16));
  placeNear('the quarry', 'quarry', at(-9, -13));

  // Hens and hay bales by the farm (the nearest tilled soil to the village).
  const farm = nearestGround(w, 'tilled_soil', at(9, -9));
  const byFarm = farm ? { x: farm.x - 3, y: farm.y + 2 } : at(5, -9);
  placeNear('a hay bale', 'hay_bale', byFarm);
  placeNear('a hay bale', 'hay_bale', { x: byFarm.x + 1, y: byFarm.y });
  for (const [dx, dy] of [[2, 1], [3, 2], [1, 3]] as const) placeNear('a hen', 'chicken', { x: byFarm.x + dx, y: byFarm.y + dy });

  // Dress the shop front, a yard and the field.
  const shop = w.features().find((feature) => feature.kind === 'shop');
  const shopSide = shop ? { x: shop.x - 1, y: shop.y + shop.h - 1 } : mainAt(-4);
  placeNear('a barrel', 'barrel', shopSide);
  placeNear('a crate', 'crate', shopSide);
  placeNear('sacks', 'sacks', shopSide);
  const hut = w.features().find((feature) => feature.kind === 'hut');
  const yard = hut ? { x: hut.x - 1, y: hut.y + hut.h - 1 } : mainAt(4);
  placeNear('a woodpile', 'woodpile', yard);
  placeNear('a flower planter', 'flower_planter', yard);
  placeNear('a scarecrow', 'scarecrow', farm ?? byFarm);

  // A dog and a cat on the square.
  placeNear('the dog', 'dog', at(0, 6));
  placeNear('the cat', 'cat', at(5, 7));

  // Ducks and a rowboat on the water.
  const pond = wettestTile(w, cx, cy);
  if (pond) {
    placeNear('the rowboat', 'rowboat', pond);
    placeNear('a duck', 'duck', { x: pond.x + 2, y: pond.y + 1 });
    placeNear('a duck', 'duck', { x: pond.x - 2, y: pond.y });
    placeNear('a duck', 'duck', { x: pond.x, y: pond.y - 2 });
  } else {
    log('City scenario: no water for the rowboat and ducks, skipped.');
  }

  // A cart on the street and a wagon at the road's end.
  placeNear('a cart', 'cart', mainAt(-5));
  placeNear('a wagon', 'wagon', mainAt(12));
  return w;
}

function nearestGround(world: World, ground: string, from: Point): Point | undefined {
  let best: { p: Point; d: number } | undefined;
  for (let y = 0; y < world.map.height; y++) {
    for (let x = 0; x < world.map.width; x++) {
      if (world.map.groundAt(x, y) !== ground) continue;
      const d = Math.abs(x - from.x) + Math.abs(y - from.y);
      if (!best || d < best.d) best = { p: { x, y }, d };
    }
  }
  return best?.p;
}

/** A water tile with water on every side (open water, not a thin stream), nearest the village. */
function wettestTile(world: World, cx: number, cy: number): Point | undefined {
  let best: { p: Point; d: number } | undefined;
  const wet = (x: number, y: number): boolean => world.map.inBounds(x, y) && world.map.waterAt(x, y) > 0;
  for (let y = 1; y < world.map.height - 1; y++) {
    for (let x = 1; x < world.map.width - 2; x++) {
      let all = true;
      for (let dy = -1; dy <= 1 && all; dy++) for (let dx = -1; dx <= 2 && all; dx++) all = wet(x + dx, y + dy);
      if (!all) continue;
      const d = Math.abs(x - cx) + Math.abs(y - cy);
      if (!best || d < best.d) best = { p: { x, y }, d };
    }
  }
  if (best) return best.p;
  // No pond: any two water tiles side by side.
  for (let y = 0; y < world.map.height; y++) for (let x = 0; x < world.map.width - 1; x++) if (wet(x, y) && wet(x + 1, y)) return { x, y };
  return undefined;
}
