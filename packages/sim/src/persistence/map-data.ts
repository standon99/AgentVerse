import { isGameMode } from '../building/game-mode.js';
import type { WorldSnapshot } from './snapshot.js';
import { validateMapContents } from './map-validation.js';

/** Identifies a portable AgentVerse map. */
export const MAP_FORMAT = 'agentverse/map';

/** The current portable map version. */
export const MAP_VERSION = 1;

const fields = [
  'seed', 'width', 'height', 'theme', 'rngState', 'ids', 'ground', 'elevation', 'mapVersion',
  'userTiles', 'features', 'zones', 'start', 'treeTarget', 'nature', 'customKinds', 'expandedFrom',
  'placeableUsage', 'rockTarget', 'animals', 'stock', 'mode',
] as const;

type MapFields = Pick<WorldSnapshot, (typeof fields)[number]>;

/** The map parts of a snapshot, with timers relative to when the map was saved. */
export type MapData = MapFields & { readonly format: typeof MAP_FORMAT; readonly version: typeof MAP_VERSION };

function select(data: MapFields): MapData {
  return {
    ...Object.fromEntries(fields.map((field) => [field, data[field]])) as MapFields,
    format: MAP_FORMAT, version: MAP_VERSION,
  };
}

function shift(data: MapData, time: number): MapData {
  return {
    ...data,
    features: data.features.map((feature) => ({
      ...feature, changeAtMs: feature.changeAtMs === null ? null : feature.changeAtMs + time,
    })),
    animals: data.animals.map((animal) => ({
      ...animal, nextAtMs: animal.nextAtMs + time,
      movement: animal.movement && { ...animal.movement, stepStartMs: animal.movement.stepStartMs + time },
    })),
    nature: { nextGrowthMs: data.nature.nextGrowthMs + time, nextSpreadMs: data.nature.nextSpreadMs + time },
  };
}

/** Copies just the portable map data. */
export function mapData(snapshot: WorldSnapshot): MapData {
  return JSON.parse(JSON.stringify(shift(select(snapshot), -snapshot.clock.timeMs))) as MapData;
}

/** Combines a map with the receiving world's clock and settings. */
export function mapSnapshot(map: MapData, world: WorldSnapshot): WorldSnapshot {
  const { expandedFrom: _previousBoundary, ...receiving } = world;
  return {
    ...receiving, ...shift(map, world.clock.timeMs),
    format: world.format, version: world.version, villagers: [], notes: [],
  };
}

function record(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Checks the map parts shared by world saves and portable files before allocating a grid. */
export function validateTerrain(data: MapFields): void {
  const invalid = (): never => { throw new Error('The map terrain or features are damaged.'); };
  const { width, height, ground, elevation, start, features, userTiles } = data;
  const integer = Number.isSafeInteger;
  const size = width * height;
  const point = (at: { x: number; y: number }): boolean =>
    at != null && integer(at.x) && integer(at.y) && at.x >= 0 && at.y >= 0 && at.x < width && at.y < height;
  if (!integer(width) || !integer(height) || width < 1 || height < 1 || size > 250_000 || !point(start)) invalid();
  const original = data.expandedFrom;
  if (original !== undefined && (original === null || !integer(original.width) || !integer(original.height)
    || original.width < 1 || original.height < 1 || original.width > width || original.height > height)) invalid();
  if (!Array.isArray(ground?.palette) || ground.palette.some((kind) => typeof kind !== 'string' || !kind)
    || !Array.isArray(ground.tiles) || ground.tiles.length !== size
    || ground.tiles.some((index) => !integer(index) || index < 0 || index >= ground.palette.length)
    || !Array.isArray(elevation) || elevation.length !== size || elevation.some((value) => !integer(value))
    || !Array.isArray(userTiles) || userTiles.some((index) => !integer(index) || index < 0 || index >= size)
    || !Array.isArray(features) || !Array.isArray(data.animals)) invalid();
  const ids = new Set<string>();
  const occupied = new Set<number>();
  for (const feature of features) {
    if (!point(feature) || !integer(feature.w) || !integer(feature.h) || feature.w < 1 || feature.h < 1
      || feature.x + feature.w > width || feature.y + feature.h > height
      || typeof feature.id !== 'string' || !feature.id || ids.has(feature.id) || typeof feature.kind !== 'string'
      || !Number.isFinite(feature.usesLeft) || (feature.changeAtMs !== null && !Number.isFinite(feature.changeAtMs))) invalid();
    ids.add(feature.id);
    for (let y = feature.y; y < feature.y + feature.h; y++) {
      for (let x = feature.x; x < feature.x + feature.w; x++) {
        const tile = y * width + x;
        if (occupied.has(tile)) invalid();
        occupied.add(tile);
      }
    }
  }
  for (const animal of data.animals) {
    if (!point(animal) || !point(animal.home) || typeof animal.id !== 'string' || ids.has(animal.id)
      || typeof animal.species !== 'string' || !Number.isFinite(animal.nextAtMs)
      || !['idle', 'walking', 'grazing'].includes(animal.state)
      || (animal.movement !== null && (!Array.isArray(animal.movement?.path) || !animal.movement.path.every(point)
        || !Array.isArray(animal.movement.stepDurations) || !animal.movement.stepDurations.every(Number.isFinite)
        || !Number.isFinite(animal.movement.stepStartMs)))) invalid();
    ids.add(animal.id);
  }
}

/** Reads a portable map and checks its required fields. */
export function readMapData(raw: unknown): MapData {
  const data = raw as MapData;
  if (!record(raw) || data.format !== MAP_FORMAT) throw new Error('This file is not an AgentVerse map.');
  if (data.version !== MAP_VERSION) throw new Error('This map file version is not supported by this app.');
  validateTerrain(data);
  if ((typeof data.seed !== 'string' && !Number.isFinite(data.seed)) || !isGameMode(data.mode)
    || !record(data.theme) || !record(data.ids) || !Object.values(data.ids).every((id) => Number.isSafeInteger(id) && id >= 0)
    || !Array.isArray(data.zones) || !Array.isArray(data.customKinds) || !record(data.placeableUsage)
    || !record(data.stock) || !Number.isSafeInteger(data.rngState) || !Number.isSafeInteger(data.mapVersion)
    || !Number.isSafeInteger(data.treeTarget) || !Number.isSafeInteger(data.rockTarget)
    || !Number.isFinite(data.nature?.nextGrowthMs) || !Number.isFinite(data.nature?.nextSpreadMs)) {
    throw new Error('The map file is damaged.');
  }
  try {
    validateMapContents(data);
  } catch {
    throw new Error('The map file is damaged.');
  }
  return JSON.parse(JSON.stringify(select(data))) as MapData;
}
