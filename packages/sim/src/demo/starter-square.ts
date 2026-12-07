import { distance, tiles } from './clear-village.js';
import { nearby } from './starter-plots.js';
import { key, type StarterBuilder } from './starter-builder.js';
import { cargo, prop, type StarterProps } from './starter-props.js';
import { inSquare, offset, squareTiles, yardTile } from './starter-site.js';

export function buildSquare(builder: StarterBuilder): void {
  const { world, square } = builder;
  const at = (x: number, y: number) => offset(square, x, y);
  // Trees left standing in the square could make the basin look as if it walls a pocket off.
  builder.clear(squareTiles(square));
  builder.stand('fountain', [at(-1, 2)]);
  const basin = new Set(tiles(at(-1, 2), 2, 2).map(key));
  builder.road(squareTiles(square).filter((p) => !basin.has(key(p))));
  const hall = world.placeables.get('town_hall')!.footprint;
  builder.stand('town_hall', [at(-Math.floor(hall.w / 2), -hall.h)]);
}

export function buildStatue(builder: StarterBuilder): void {
  const { world, square } = builder;
  const statue = nearby(offset(square, -6, 2), 7).find((p) => {
    if (inSquare(square, p) || !builder.canStand('statue', p)) return false;
    const ring = tiles(offset(p, -1, -1), 3, 3);
    if (!ring.every((q) => yardTile(world, q) &&
      [...world.animals(), ...world.villagers()].every((actor) => distance(actor, q) !== 0))) return false;
    builder.clear(ring);
    return builder.place({ placeable: 'statue', at: p }) === undefined;
  });
  if (statue === undefined) builder.skip('statue', 'no clear ring at the west entrance');
}

export function furnishSquare(builder: StarterBuilder, props: StarterProps): void {
  const at = (x: number, y: number) => offset(builder.square, x, y);
  const west = prop(builder, 'market_stall', at(-7, 2), 7);
  prop(builder, 'market_stall', at(2, 6), 5);
  if (west) cargo(builder, props, offset(west, -1, 1), true);
  prop(builder, 'bench', at(-1, 6), 1);
  prop(builder, 'bench', at(4, 2), 1);
  prop(builder, 'bench', at(-5, 4), 1);
  for (const [x, y] of [[-5, -1], [4, 0], [-5, 5], [4, 6]] as const) {
    prop(builder, 'flowers', at(x, y + 1), 2);
    prop(builder, 'bush', at(x, y - 1), 2);
  }
  for (const x of [-3, 2]) prop(builder, props.flower_planter, at(x, -1), 1);
  prop(builder, props.flower_planter, at(1, 6), 1);
}

export function settleSquare(builder: StarterBuilder): void {
  const { world, square } = builder;
  const basin = offset(square, 0, 3);
  const positions = squareTiles(square).filter((p) => builder.roads.has(key(p)))
    .sort((a, b) => distance(a, basin) - distance(b, basin));
  for (const villager of world.villagers()) {
    world.holdVillager(villager.id);
    positions.some((p) => world.placeVillager(villager.id, p.x, p.y).ok);
    world.releaseVillager(villager.id);
  }
}
