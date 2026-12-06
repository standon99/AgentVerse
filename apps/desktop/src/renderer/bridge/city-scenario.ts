import type { Point, World } from '@agent-village/sim';
import { buildTown } from './town-scenario.js';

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
  const town = buildTown(world);
  const { x: cx, y: cy } = town.snapshot().start;
  const at = (dx: number, dy: number): Point => ({ x: cx + dx, y: cy + dy });
  const w = town;

  /** Places one piece at the wanted tile or the nearest the simulation accepts, finished at once; logs when none. */
  const put = (label: string, placeable: string, wanted: Point, reach = 6): Point | undefined => {
    for (let r = 0; r <= reach; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const spot = { x: wanted.x + dx, y: wanted.y + dy };
          if (!w.previewPlacement({ placeable, at: spot, source: 'user' }).ok) continue;
          const result = w.place({ placeable, at: spot, source: 'user' });
          if (!result.accepted) continue;
          w.completeConstructionNow(result.placementId);
          return spot;
        }
      }
    }
    log(`City scenario: no room for ${label}, skipped.`);
    return undefined;
  };

  // The square, with its fountain and statue, and the seats and signs round it.
  const square = at(2, 5);
  put('the fountain', 'fountain', square);
  put('the statue', 'statue', { x: square.x + 3, y: square.y - 1 });
  for (const [dx, dy] of [[-2, 1], [4, 3], [-2, 4]] as const) put('a bench', 'bench', { x: square.x + dx, y: square.y + dy }, 3);
  put('a signpost', 'signpost', at(-1, 2), 3);
  put('a signpost', 'signpost', at(12, 2), 4);

  // Along the main street: the inn, the shop and two townhouses on its north side, the workshop on its south.
  put('the tavern', 'tavern', at(-9, -3), 7);
  put('the shop', 'shop', at(-4, -3), 7);
  put('a townhouse', 'townhouse', at(4, -3), 7);
  put('a townhouse', 'townhouse', at(7, -3), 7);
  put('the workshop', 'workshop', at(10, 3), 7);

  // By the bridge (where the main street crosses the water), a watchtower.
  const bridge = [...w.features()].find((f) => f.kind === 'bridge');
  put('the watchtower', 'watchtower', bridge ? { x: bridge.x + 3, y: bridge.y - 3 } : at(15, -3), 8);

  // The keep and its quarry, off to the north-west.
  put('the keep', 'stone_keep', at(-16, -16), 9);
  put('the quarry', 'quarry', at(-9, -13), 9);

  // A fenced pen with a gate, holding sheep and a cow.
  const pen = put('the pen ground', 'farm_plot', at(-6, 11), 6);
  if (pen) {
    // The plot is only a clear, flat patch to measure from: the pen is fenced round it, the plot ground then put back to grass.
    const ring = { x0: pen.x - 1, y0: pen.y - 1, x1: pen.x + 4, y1: pen.y + 3 };
    const fenced = w.place({ placeable: 'fence', around: ring, source: 'user' });
    if (fenced.accepted) w.completeConstructionNow(fenced.placementId);
    else log('City scenario: no room for the pen fence, skipped.');
    for (let y = pen.y; y < pen.y + 3; y++) for (let x = pen.x; x < pen.x + 4; x++) w.applyUserEdit({ type: 'setGround', x, y, ground: 'grass' });
    for (const [species, dx, dy] of [['sheep', 0, 0], ['sheep', 2, 1], ['sheep', 3, 2], ['cow', 1, 2]] as const) put(`a ${species}`, species, { x: pen.x + dx, y: pen.y + dy }, 0);
  } else {
    log('City scenario: no room for the pen, skipped.');
  }

  // Hens and hay bales by the farm (the nearest tilled soil to the village).
  const farm = nearestGround(w, 'tilled_soil', at(9, -9));
  const byFarm = farm ? { x: farm.x - 3, y: farm.y + 2 } : at(5, -9);
  put('a hay bale', 'hay_bale', byFarm, 4);
  put('a hay bale', 'hay_bale', { x: byFarm.x + 1, y: byFarm.y }, 4);
  for (const [dx, dy] of [[2, 1], [3, 2], [1, 3]] as const) put('a hen', 'chicken', { x: byFarm.x + dx, y: byFarm.y + dy }, 3);

  // A dog and a cat on the square.
  put('the dog', 'dog', at(0, 6), 4);
  put('the cat', 'cat', at(5, 7), 4);

  // Ducks and a rowboat on the water.
  const pond = wettestTile(w, cx, cy);
  if (pond) {
    put('the rowboat', 'rowboat', pond, 6);
    put('a duck', 'duck', { x: pond.x + 2, y: pond.y + 1 }, 4);
    put('a duck', 'duck', { x: pond.x - 2, y: pond.y }, 4);
    put('a duck', 'duck', { x: pond.x, y: pond.y - 2 }, 4);
  } else {
    log('City scenario: no water for the rowboat and ducks, skipped.');
  }

  // A cart on the street and a wagon at the road's end.
  put('a cart', 'cart', at(-5, 0), 4);
  put('a wagon', 'wagon', at(12, 0), 5);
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
