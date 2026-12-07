import type { Point } from '../core/geometry.js';
import { isOnDoorstep, sitingView } from '../building/siting.js';
import { treeRoomView, whatTreeWouldCover } from '../world/tree-room.js';
import { beside, key, type StarterBuilder } from './starter-builder.js';
import { nearby } from './starter-plots.js';
import { besideStatue } from './starter-spacing.js';
import { inSquare, yardTile } from './starter-site.js';

export const extraProps = {
  barrel: 'barrel', crate: 'crate', sacks: 'sacks', woodpile: 'woodpile',
  flower_planter: 'flower_planter', scarecrow: 'scarecrow',
};

export type StarterProps = Readonly<typeof extraProps>;

export function prop(builder: StarterBuilder, id: string, at: Point, radius = 2): Point | undefined {
  const { world } = builder;
  const view = sitingView(world.map, world.kinds);
  const statue = world.features().find(({ kind }) => kind === 'statue');
  const options = nearby(at, radius).filter((p) => (statue === undefined || !besideStatue(statue, p)) && !inSquare(builder.square, p) &&
    !isOnDoorstep(view, null, p.x, p.y) && !builder.roads.has(key(p)) &&
    !['tilled_soil', 'dirt'].includes(world.map.groundAt(p.x, p.y)));
  if (id !== 'fence' && world.placeables.get(id)) return builder.stand(id, options, 'no clear verge for the decoration');
  if (!['flowers', 'bush', 'tree', 'fence'].includes(id)) return undefined;
  const crown = treeRoomView(world.map, world.kinds);
  for (const p of options) {
    const feature = world.map.featureAt(p.x, p.y);
    if (!yardTile(world, p) || (id === 'tree' && whatTreeWouldCover(crown, p.x, p.y) !== null)) continue;
    if (feature?.kind === id) {
      if (builder.placed.some((entry) => entry.tiles.some((q) => key(q) === key(p)))) continue;
      builder.placed.push({ id, tiles: [p] });
      return p;
    }
    if (feature !== undefined) continue;
    if (builder.edit(id, p)) return p;
  }
  builder.skip(id, 'no free ground for the yard or verge planting');
  return undefined;
}

export function cargo(builder: StarterBuilder, props: StarterProps, at: Point, third = false): void {
  const ids = [props.barrel, props.crate, ...(third ? [props.sacks] : [])]
    .filter((id) => builder.world.placeables.get(id) !== undefined);
  if (ids.length < 2) return;
  const view = sitingView(builder.world.map, builder.world.kinds);
  const free = (p: Point): boolean => !inSquare(builder.square, p) &&
    !isOnDoorstep(view, null, p.x, p.y) && builder.world.map.groundAt(p.x, p.y) !== 'dirt';
  for (const p of nearby(at, 3)) {
    if (!free(p) || !builder.canStand(ids[0]!, p)) continue;
    const rest = beside(p).filter((q) => free(q) && ids.slice(1).every((id) => builder.canStand(id, q)));
    if (rest.length < ids.length - 1) continue;
    [p, ...rest].slice(0, ids.length).forEach((q, i) => builder.stand(ids[i]!, [q]));
    return;
  }
  for (const id of ids) builder.skip(id, 'no adjoining free tiles for a cargo cluster');
}

export function animal(builder: StarterBuilder, id: string, at: Point, radius = 2): void {
  let reason = 'no clear ground for the animal';
  const statue = builder.world.features().find(({ kind }) => kind === 'statue');
  for (const p of nearby(at, radius)) {
    if ((statue !== undefined && besideStatue(statue, p)) || !yardTile(builder.world, p) || builder.world.map.featureAt(p.x, p.y) !== undefined) continue;
    if (builder.placed.some((entry) => entry.id === 'meadow' && entry.tiles.some((q) => key(p) === key(q))) &&
        id !== 'cow' && id !== 'sheep') continue;
    const refusal = builder.place({ placeable: id, at: p });
    if (refusal === undefined) return;
    reason = refusal;
  }
  builder.skip(id, reason);
}
