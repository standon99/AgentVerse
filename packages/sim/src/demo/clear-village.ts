import type { Point } from '../core/geometry.js';
import type { World } from '../world.js';

export const RESERVED_STOCK = 'starter:reserved-stock';

export function tiles(at: Point, width = 1, height = 1): Point[] {
  return Array.from({ length: width * height }, (_, index) => ({
    x: at.x + index % width,
    y: at.y + Math.floor(index / width),
  }));
}

export function isVillageFeature(world: World, kind: string): boolean {
  const tags = world.kinds.features.get(kind)?.tags ?? [];
  return tags.some((tag) => ['built', 'site', 'crop', 'stump', 'placeholder'].includes(tag));
}

/** Returns a cleared copy. Restoring the edited state derives water after all dams are gone. */
export function clearVillage(world: World): World {
  const snapshot = world.snapshot();
  const { width, height, ground } = snapshot;
  const userTiles = new Set(snapshot.userTiles);
  const removed = new Set(snapshot.features.filter((feature) => isVillageFeature(world, feature.kind)).map(({ id }) => id));
  const reset = ground.tiles.map((value, index) => {
    const kind = ground.palette[value] ?? 'grass';
    return kind === 'road' || world.kinds.ground.get(kind)?.farmland === true || userTiles.has(index);
  });
  const palette = [...ground.palette];
  if (!palette.includes('grass')) palette.push('grass');
  const grass = palette.indexOf('grass');
  const restored = ground.tiles.map((value, index) => {
    if (!reset[index]) return value;
    const x = index % width;
    const y = Math.floor(index / width);
    const votes = new Map<number, number>();
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      if (x + dx < 0 || x + dx >= width || y + dy < 0 || y + dy >= height) continue;
      const neighbour = index + dy * width + dx;
      const groundId = ground.tiles[neighbour];
      if (groundId === undefined || reset[neighbour]) continue;
      votes.set(groundId, (votes.get(groundId) ?? 0) + (Math.abs(dx) + Math.abs(dy) === 1 ? 3 : 1));
    }
    return [...votes].sort(([a, countA], [b, countB]) => countB - countA || Number(b === grass) - Number(a === grass) || a - b)[0]?.[0] ?? grass;
  });
  const stock: Record<string, number> = {};
  for (const items of Object.values(snapshot.stock)) {
    for (const [item, count] of Object.entries(items)) stock[item] = (stock[item] ?? 0) + count;
  }
  const cleared = world.fork({
    ...snapshot,
    ground: { palette, tiles: restored },
    features: snapshot.features.filter(({ id }) => !removed.has(id)),
    villagers: snapshot.villagers.map((villager) => {
      const target = villager.task?.target.featureId;
      return target != null && removed.has(target) ? { ...villager, movement: null, task: null } : villager;
    }),
    mapVersion: snapshot.mapVersion + 1,
    userTiles: [],
    stock: Object.keys(stock).length === 0 ? {} : { [RESERVED_STOCK]: stock },
  });
  const affected = (x: number, y: number): boolean => {
    const feature = world.map.featureAt(x, y);
    return (feature !== undefined && removed.has(feature.id)) || cleared.map.waterAt(x, y) > world.map.waterAt(x, y);
  };
  const nearestDry = (at: Point): Point[] => tiles({ x: 0, y: 0 }, width, height)
    .filter(({ x, y }) => cleared.map.waterAt(x, y) === 0)
    .sort((a, b) => distance(a, at) - distance(b, at));
  for (const { id, x, y } of snapshot.villagers) {
    if (!affected(x, y)) continue;
    cleared.holdVillager(id);
    nearestDry({ x, y }).some((at) => cleared.placeVillager(id, at.x, at.y).ok);
    cleared.releaseVillager(id);
  }
  for (const { id, x, y } of snapshot.animals) {
    if (!affected(x, y)) continue;
    cleared.holdAnimal(id);
    nearestDry({ x, y }).some((at) => cleared.placeAnimal(id, at.x, at.y).ok);
    cleared.releaseAnimal(id);
  }
  return cleared;
}

export function distance(a: Point, b: Point): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}