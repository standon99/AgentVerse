import { distance, tiles } from './clear-village.js';
import { key, type StarterBuilder } from './starter-builder.js';
import { cargo, prop, type StarterProps } from './starter-props.js';
import { offset, squareTiles } from './starter-site.js';

export function buildSquare(builder: StarterBuilder): void {
  const { world, square } = builder;
  const at = (x: number, y: number) => offset(square, x, y);
  builder.stand('fountain', [at(-1, 2)]);
  const basin = new Set(tiles(at(-1, 2), 2, 2).map(key));
  builder.road(squareTiles(square).filter((p) => !basin.has(key(p))));
  const hall = world.placeables.get('town_hall')!.footprint;
  builder.stand('town_hall', [at(-Math.floor(hall.w / 2), -hall.h)]);
}

export function furnishSquare(builder: StarterBuilder, props: StarterProps): void {
  const at = (x: number, y: number) => offset(builder.square, x, y);
  const west = prop(builder, 'market_stall', at(-7, 2));
  prop(builder, 'market_stall', at(2, 6));
  if (west) cargo(builder, props, offset(west, -1, 1), true);
  prop(builder, 'statue', at(-5, 2), 4);
  prop(builder, 'bench', at(-1, 6), 1);
  prop(builder, 'bench', at(4, 2), 1);
  prop(builder, 'bench', at(-5, 4), 1);
  for (const [x, y] of [[-5, -1], [4, 0], [-5, 5], [4, 6]] as const) {
    prop(builder, 'lamp_post', at(x, y), 2);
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
