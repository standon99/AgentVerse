import type { Point } from '../core/geometry.js';
import { isOnDoorstep, sitingView } from '../building/siting.js';
import { distance, tiles } from './clear-village.js';
import { key, type StarterBuilder } from './starter-builder.js';
import { nearby, type Plot } from './starter-plots.js';
import { animal, prop, type StarterProps } from './starter-props.js';
import { besideStatue, isStarterBuilding } from './starter-spacing.js';
import { offset, yardTile } from './starter-site.js';
import type { Crossing } from './starter-water.js';

function fieldTile(builder: StarterBuilder, p: Point): boolean {
  const statue = builder.world.features().find(({ kind }) => kind === 'statue');
  return (statue === undefined || !besideStatue(statue, p)) && !builder.roads.has(key(p)) &&
    builder.roadable(p) && builder.world.map.groundAt(p.x, p.y) !== 'dirt';
}

/** True beside a building's walls, or within two tiles of the keep, which stands apart. */
function nearBuilding(builder: StarterBuilder, p: Point): boolean {
  const { world } = builder;
  return world.features().some((f) => {
    if (!isStarterBuilding(world, f.kind)) return false;
    const margin = f.kind === 'stone_keep' ? 2 : 1;
    return p.x >= f.x - margin && p.x < f.x + f.w + margin && p.y >= f.y - margin && p.y < f.y + f.h + margin;
  });
}

function sow(builder: StarterBuilder, at: Point, w: number, h: number, stages: readonly string[],
  bare?: Point): boolean {
  const plot = tiles(at, w, h);
  const view = sitingView(builder.world.map, builder.world.kinds);
  if (!plot.every((p) => fieldTile(builder, p) && !isOnDoorstep(view, null, p.x, p.y) &&
      builder.world.kinds.ground.get(builder.world.map.groundAt(p.x, p.y))?.fertile)) return false;
  builder.clear(plot);
  if (builder.place({ placeable: 'farm_plot', at, size: { w, h } }) !== undefined) return false;
  for (const p of plot) {
    if (bare && key(p) === key(bare)) continue;
    builder.edit(stages[(p.y - at.y) % stages.length]!, p);
  }
  return true;
}

export function garden(builder: StarterBuilder, options: readonly Point[], w: number): void {
  if (!options.some((at) => sow(builder, at, w, 2, ['crop_growing', 'crop_ripe']))) {
    builder.skip('farm_plot', 'no clear fertile ground for this kitchen garden');
  }
}

function boundary(at: Point, w: number, h: number): Point[] {
  return tiles(offset(at, -1, -1), w + 2, h + 2)
    .filter((p) => p.x < at.x || p.x >= at.x + w || p.y < at.y || p.y >= at.y + h);
}

function enclose(builder: StarterBuilder, ring: readonly Point[], gate?: Point): void {
  builder.clear(ring);
  for (const p of ring) builder.edit(gate && key(p) === key(gate) ? 'gate' : 'fence', p);
}

function scarecrow(builder: StarterBuilder, id: string, at: Point): void {
  if (!builder.world.placeables.get(id)) return;
  builder.ground('dirt', [at]);
  const refusal = builder.place({ placeable: id, at });
  if (refusal) builder.skip(id, refusal);
}

function mainField(builder: StarterBuilder, goal: Point, props: StarterProps): Point | undefined {
  const { world } = builder;
  const wet = tiles({ x: 0, y: 0 }, world.map.width, world.map.height)
    .filter((p) => world.map.waterAt(p.x, p.y) > 0);
  const view = sitingView(world.map, world.kinds);
  const options = nearby(goal, 26).flatMap((at) => ([[6, 4], [4, 6]] as const).map(([w, h]) => ({
    at, w, h, score: distance(at, goal) + Number(w === 4) * 3 +
      wet.reduce((best, p) => Math.min(best, distance(offset(at, Math.floor(w / 2), Math.floor(h / 2)), p)), 12) * 2,
  }))).sort((a, b) => a.score - b.score);
  for (const { at, w, h } of options) {
    const ring = boundary(at, w, h);
    if (!ring.every((p) => fieldTile(builder, p) && !isOnDoorstep(view, null, p.x, p.y)) ||
        !tiles(at, w, h).every((p) => fieldTile(builder, p) &&
          world.kinds.ground.get(world.map.groundAt(p.x, p.y))?.fertile)) continue;
    const reserved = new Set(tiles(offset(at, -1, -1), w + 2, h + 2).map(key));
    const entries = [[2, -1, 0, -1], [-1, 1, -1, 0], [2, h, 0, 1], [w, 2, 1, 0]] as const;
    const approaches = entries.flatMap(([x, y, dx, dy]) => {
      const gate = offset(at, x, y);
      const path = builder.connect(offset(gate, dx, dy), 11, reserved, true, false);
      return path ? [{ gate, path }] : [];
    }).sort((a, b) => a.path.length - b.path.length);
    const approach = approaches[0];
    if (!approach) continue;
    const bare = world.placeables.get(props.scarecrow) ? offset(at, w - 2, 1) : undefined;
    if (!sow(builder, at, w, h, ['crop_seedling', 'crop_growing', 'crop_ripe', 'crop_growing'], bare)) continue;
    enclose(builder, ring, approach.gate);
    builder.ground('dirt', approach.path);
    if (bare) scarecrow(builder, props.scarecrow, bare);
    return offset(at, Math.floor(w / 2), Math.floor(h / 2));
  }
  builder.skip('farm_plot', 'no fertile streamside plot fits the main field, fence and gate approach');
}

function openField(builder: StarterBuilder, goal: Point, props: StarterProps): void {
  for (const at of nearby(goal, 12)) {
    const bare = builder.world.placeables.get(props.scarecrow) ? offset(at, 1, 2) : undefined;
    if (!sow(builder, at, 4, 3, ['crop_ripe'], bare)) continue;
    if (bare) scarecrow(builder, props.scarecrow, bare);
    prop(builder, 'hay_bale', offset(at, 0, 3));
    prop(builder, 'hay_bale', offset(at, 2, 3));
    prop(builder, 'wagon', offset(at, 4, 3), 4);
    return;
  }
  builder.skip('farm_plot', 'no room for an open harvest field on the village edge');
}

/** Walks animals already standing on the plot out of the way before it is fenced. */
function moveAside(builder: StarterBuilder, area: ReadonlySet<string>): void {
  const { world } = builder;
  for (const { id, x, y } of world.animals().filter((animal) => area.has(key(animal)))) {
    world.holdAnimal(id);
    nearby({ x, y }, 6).some((p) => !area.has(key(p)) && yardTile(world, p) &&
      world.map.featureAt(p.x, p.y) === undefined && world.placeAnimal(id, p.x, p.y).ok);
    world.releaseAnimal(id);
  }
}

function pasture(builder: StarterBuilder, goal: Point): void {
  const view = sitingView(builder.world.map, builder.world.kinds);
  // Keep the fence off building walls where the map allows it.
  for (const apart of [true, false]) for (const at of nearby(goal, 13)) {
    const meadow = tiles(at, 4, 5);
    const ring = boundary(at, 4, 5);
    const villagers = new Set(builder.world.villagers().map(key));
    if (![...meadow, ...ring].every((p) => fieldTile(builder, p) && !isOnDoorstep(view, null, p.x, p.y) &&
      !villagers.has(key(p)) && !(apart && nearBuilding(builder, p)))) continue;
    moveAside(builder, new Set([...meadow, ...ring].map(key)));
    builder.clear(meadow);
    builder.ground('meadow', meadow);
    // Gates are walkable and the livestock can reach all sides from the centre.
    enclose(builder, ring);
    animal(builder, 'sheep', offset(at, 0, 1), 0);
    animal(builder, 'sheep', offset(at, 2, 3), 0);
    animal(builder, 'cow', offset(at, 3, 1), 0);
    return;
  }
  builder.skip('pasture', 'no dry 4 by 5 meadow with room for an enclosing fence');
}

export function buildFields(builder: StarterBuilder, crossing: Crossing | undefined, farmer: Plot | undefined,
  props: StarterProps): Point | undefined {
  const { square } = builder;
  const bank = crossing?.far ?? farmer ?? square;
  const field = mainField(builder, offset(bank, 2, 3), props);
  openField(builder, offset(square, -12, 9), props);
  pasture(builder, offset(square, -13, -9));
  return field;
}
