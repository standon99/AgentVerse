import { SeededRandom } from '../core/random.js';
import type { WorldSnapshot } from '../persistence/snapshot.js';
import type { MapView } from '../world/map-view.js';
import type { KindRegistries } from '../world/kinds.js';
import { WorldGenerator } from './world-generator.js';

/** Width of a new world. */
export const DEFAULT_MAP_WIDTH = 72;

/** Height of a new world. */
export const DEFAULT_MAP_HEIGHT = 45;

/** Extends an old map east and south without shifting any existing coordinates. */
export function growMap(snapshot: WorldSnapshot, old: MapView, kinds: KindRegistries): WorldSnapshot {
  const width = Math.max(snapshot.width, DEFAULT_MAP_WIDTH);
  const height = Math.max(snapshot.height, DEFAULT_MAP_HEIGHT);
  if (width === snapshot.width && height === snapshot.height) return snapshot;
  const { seed, theme } = snapshot;
  const fresh = new WorldGenerator().generate({ width, height, seed, theme, kinds, villagerCount: 0 }).grid;
  const random = new SeededRandom(seed).fork('grow-map');
  const palette = [...snapshot.ground.palette];
  const tiles: number[] = [];
  const elevation: number[] = [];
  const dry = new Set<number>();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const edgeX = Math.min(x, snapshot.width - 1);
      const edgeY = Math.min(y, snapshot.height - 1);
      const index = edgeY * snapshot.width + edgeX;
      const distance = x - edgeX + y - edgeY;
      if (distance === 0) {
        tiles.push(snapshot.ground.tiles[index]!);
        elevation.push(snapshot.elevation[index]!);
        continue;
      }
      const continued = (x === edgeX || y === edgeY) && old.waterAt(edgeX, edgeY) > 0;
      const besideWater = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]]
        .some(([dx, dy]) => old.waterAt(edgeX + dx!, edgeY + dy!) > 0);
      const blend = random.next() < Math.max(0, 1 - distance / 5);
      let ground = continued ? theme.ground.shore : blend ? old.groundAt(edgeX, edgeY) : fresh.groundAt(x, y);
      if (ground === 'road' || kinds.ground.get(ground)?.farmland) ground = theme.ground.base;
      if (!palette.includes(ground)) palette.push(ground);
      tiles.push(palette.indexOf(ground));
      const edgeLevel = snapshot.elevation[index]!;
      const freshLevel = fresh.elevationAt(x, y);
      elevation.push(continued ? edgeLevel - distance : besideWater ? Math.max(edgeLevel + 2, freshLevel) : blend ? edgeLevel : freshLevel);
      if (!continued && !besideWater) dry.add(y * width + x);
    }
  }
  let featureNumber = snapshot.features.reduce((number, { id }) => Math.max(number, Number(/^f(\d+)$/.exec(id)?.[1] ?? 0)), snapshot.ids['f'] ?? 0);
  featureNumber = snapshot.villagers.reduce((number, { cart }) => Math.max(number, Number(/^f(\d+)$/.exec(cart?.id ?? '')?.[1] ?? 0)), featureNumber);
  const additions = fresh.allFeatures().filter((feature) =>
    dry.has(feature.y * width + feature.x) && feature.w === 1 && feature.h === 1
    && feature.kind !== theme.springKind && !kinds.features.get(feature.kind)?.tags.includes('built'),
  ).map((feature) => ({
    ...feature, id: `f${++featureNumber}`,
    changeAtMs: feature.changeAtMs === null ? null : feature.changeAtMs + snapshot.clock.timeMs,
  }));
  return {
    ...snapshot, width, height, ground: { palette, tiles }, elevation,
    expandedFrom: { width: snapshot.width, height: snapshot.height },
    features: [...snapshot.features, ...additions],
    ids: { ...snapshot.ids, f: featureNumber },
    userTiles: snapshot.userTiles.map((index) => Math.floor(index / snapshot.width) * width + index % snapshot.width),
    mapVersion: snapshot.mapVersion + 1,
    treeTarget: snapshot.treeTarget + additions.filter((feature) => kinds.features.get(feature.kind)?.tags.includes('tree')).length,
    rockTarget: snapshot.rockTarget + additions.filter((feature) => kinds.features.get(feature.kind)?.tags.includes('rock')).length,
  };
}
