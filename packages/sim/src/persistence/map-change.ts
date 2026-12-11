import type { Point } from '../core/geometry.js';
import { IdSource } from '../core/id-source.js';
import type { World } from '../world.js';
import { WorldWalkability } from '../villagers/pathfinder.js';
import { mapSnapshot, readMapData, type MapData } from './map-data.js';

/** Prepares a receiving world and places its villagers on dry, unoccupied tiles. */
export function prepareMap(world: World, raw: unknown, wiping = false): World {
  const map = readMapData(raw);
  const previous = world.snapshot();
  let snapshot = mapSnapshot(map, previous);
  let candidate: World;
  try {
    candidate = world.fork(snapshot);
  } catch {
    throw new Error('The map file is damaged.');
  }
  if (candidate.restoreReport().length > 0) throw new Error('This map contains things this app cannot restore.');
  const grown = wiping ? candidate : candidate.growMap();
  if (grown !== candidate) {
    candidate = grown;
    snapshot = candidate.snapshot();
  }
  const { width, height } = candidate.map;
  const walk = new WorldWalkability(candidate.map, candidate.kinds);
  const occupied = new Set(candidate.animals().map(({ x, y }) => y * width + x));
  const free: Point[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!occupied.has(y * width + x) && candidate.map.waterAt(x, y) === 0
        && candidate.map.featureAt(x, y) === undefined && walk.isWalkable(x, y)) free.push({ x, y });
    }
  }
  if (free.length < previous.villagers.length) throw new Error('There is not enough free ground for all your villagers.');
  const ids = new IdSource(candidate.snapshot().ids);
  const staying = new Set<string>();
  if (wiping) {
    for (const villager of previous.villagers) {
      const index = free.findIndex((spot) => spot.x === villager.x && spot.y === villager.y);
      const departed = world.map.featureAt(villager.x, villager.y);
      if (index < 0 || (departed !== undefined && !candidate.map.featureById(departed.id))) continue;
      staying.add(villager.id);
      free.splice(index, 1);
    }
  }
  const villagers = previous.villagers.map((villager) => {
    const { cart: _cart, ...kept } = villager;
    if (staying.has(villager.id)) return { ...kept, movement: null, task: null };
    const origin = wiping ? villager : map.start;
    free.sort((a, b) => distance(a, origin) - distance(b, origin));
    return { ...kept, ...free.shift()!, movement: null, task: null };
  });
  for (const villager of villagers) occupied.add(villager.y * width + villager.x);
  const equipped = villagers.map((villager, index) => {
    const cart = previous.villagers[index]?.cart;
    if (wiping || cart === undefined) return villager;
    const spot = free.find(({ x, y }) => x + 1 < width && !occupied.has(y * width + x)
      && !occupied.has(y * width + x + 1) && candidate.map.waterAt(x + 1, y) === 0
      && candidate.map.featureAt(x + 1, y) === undefined);
    if (!spot) return villager;
    const indexOnMap = spot.y * width + spot.x;
    occupied.add(indexOnMap);
    occupied.add(indexOnMap + 1);
    return { ...villager, cart: { ...cart, ...spot, id: ids.next('f') } };
  });
  return world.fork({ ...snapshot, ids: ids.toJSON(), villagers: equipped });
}

function distance(a: Point, b: Point): number {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}

/** Strips built objects and replaces made ground with the nearest natural ground. */
export function wipedMap(world: World): MapData {
  const map = world.snapshotMap();
  const { width, height, ground } = map;
  const palette = [...ground.palette];
  if (!palette.includes(map.theme.ground.base)) palette.push(map.theme.ground.base);
  const made = new Set(map.userTiles);
  const natural = ground.tiles.map((value, index) => !made.has(index) && ground.palette[value] !== 'road'
    && !world.kinds.ground.get(ground.palette[value]!)?.farmland);
  const tiles = [...ground.tiles];
  const queue: number[] = [];
  natural.forEach((keep, index) => { if (keep) queue.push(index); });
  if (queue.length === 0) tiles.fill(palette.indexOf(map.theme.ground.base));
  for (let head = 0; head < queue.length; head++) {
    const index = queue[head]!;
    const x = index % width;
    const y = Math.floor(index / width);
    for (const next of [x > 0 ? index - 1 : -1, x + 1 < width ? index + 1 : -1,
      y > 0 ? index - width : -1, y + 1 < height ? index + width : -1]) {
      if (next < 0 || natural[next]) continue;
      natural[next] = true;
      tiles[next] = tiles[index]!;
      queue.push(next);
    }
  }
  const features = map.features.filter((feature) => {
    const kind = world.kinds.features.get(feature.kind);
    return feature.site === undefined && (kind?.emitsWater
      || (feature.placedBy === 'world' && !kind?.tags.some((tag) => ['built', 'crop', 'placeholder'].includes(tag))));
  });
  const ids = new Set(features.map((feature) => feature.id));
  return {
    ...map, features, ground: { palette, tiles }, userTiles: [],
    stock: Object.fromEntries(Object.entries(map.stock).filter(([id]) => ids.has(id))),
    mapVersion: map.mapVersion + 1,
  };
}
