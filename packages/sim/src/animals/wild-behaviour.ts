import { chebyshev, type Point } from '../core/geometry.js';
import { hasTag, type KindRegistries } from '../world/kinds.js';
import type { TileGrid } from '../world/tile-grid.js';
import type { SeededRandom } from '../core/random.js';
import type { Animal, AnimalMode } from './animal.js';
import type { AnimalDeps } from './animal-system.js';
import type { AnimalWalkability } from './animal-walkability.js';

const directions = [
  { x: 0, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 0 }, { x: 1, y: 1 },
  { x: 0, y: 1 }, { x: -1, y: 1 }, { x: -1, y: 0 }, { x: -1, y: -1 },
];

export function isWildMeadow(ground: string): boolean {
  return ground === 'grass' || ground === 'meadow';
}

export function nearTrees(grid: TileGrid, kinds: KindRegistries, x: number, y: number, radius: number): boolean {
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (!grid.inBounds(x + dx, y + dy)) continue;
      const feature = grid.featureAt(x + dx, y + dy);
      const kind = feature && kinds.features.get(feature.kind);
      if (kind && hasTag(kind, 'tree') && kind.stage !== 'sapling') return true;
    }
  }
  return false;
}

export function nearestThreat(at: Point, threats: Iterable<Point>, range: number): Point | undefined {
  let nearest: Point | undefined;
  for (const threat of threats) {
    const distance = chebyshev(at, threat);
    if (distance > range || (nearest && distance === range)) continue;
    range = distance;
    nearest = threat;
  }
  return nearest;
}

function escapePath(at: Point, threat: Point, length: number, walk: AnimalWalkability, safe: (point: Point) => boolean): Point[] {
  const awayX = at.x - threat.x;
  const awayY = at.y - threat.y;
  const score = (direction: Point): number => (direction.x * awayX + direction.y * awayY) / Math.hypot(direction.x, direction.y);
  const ordered = [...directions].sort((a, b) => score(b) - score(a));
  let best: Point[] = [];
  for (const direction of ordered) {
    if (score(direction) <= 0 && (awayX !== 0 || awayY !== 0)) break;
    const path: Point[] = [];
    let from = at;
    for (let step = 0; step < length; step++) {
      const next = { x: from.x + direction.x, y: from.y + direction.y };
      if (!walk.isStandable(next.x, next.y) || !safe(next) || chebyshev(next, threat) <= chebyshev(from, threat)) break;
      if (direction.x && direction.y && (!walk.isStandable(next.x, from.y) || !walk.isStandable(from.x, next.y))) break;
      path.push(next);
      from = next;
    }
    if (path.length === length) return path;
    if (path.length > best.length) best = path;
  }
  return best;
}

function wildWalk(
  animal: Animal, deps: AnimalDeps, rng: SeededRandom, walk: AnimalWalkability, shelter: boolean,
  findPath: (goal: Point) => Point[] | null, safe: (point: Point) => boolean,
): Point[] | null {
  const rabbit = animal.species === 'rabbit';
  const radius = shelter ? 10 : deps.kinds.species.require(animal.species).roam;
  if (shelter && nearTrees(deps.grid, deps.kinds, animal.x, animal.y, 1)) return null;
  const candidates: Point[] = [];
  const open: Point[] = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (!dx && !dy) continue;
      const x = animal.x + dx;
      const y = animal.y + dy;
      if (!walk.isStandable(x, y) || !safe({ x, y })) continue;
      if (rabbit || nearTrees(deps.grid, deps.kinds, x, y, shelter ? 1 : 2)) candidates.push({ x, y });
      else if (!shelter) open.push({ x, y });
    }
  }
  for (let tries = 0; tries < 8; tries++) {
    const choices = candidates.length > 0 ? candidates : open;
    if (choices.length === 0) break;
    const [goal] = choices.splice(rng.int(0, choices.length), 1);
    const path = findPath(goal as Point);
    if (path && path.length > 0 && path.length <= (rabbit ? radius : radius * 2) && path.every(safe)) return path;
  }
  return null;
}

function villagerDistance(point: Point, villagers: ReadonlyMap<string, Point>): number {
  let range = Infinity;
  for (const villager of villagers.values()) range = Math.min(range, chebyshev(point, villager));
  return range;
}

export function foxStepAllowed(from: Point, next: Point, villagers: ReadonlyMap<string, Point>): boolean {
  const distance = villagerDistance(next, villagers);
  return distance >= 4 || distance > villagerDistance(from, villagers);
}

interface WildActions {
  move(path: Point[], speed?: number): void;
  stop(): void;
  mode(mode: AnimalMode): void;
  idleDelay(): number;
  findPath(goal: Point): Point[] | null;
}

export function liveWild(
  animal: Animal, now: number, deps: AnimalDeps, villagers: ReadonlyMap<string, Point>,
  foxes: Iterable<Point>, walk: AnimalWalkability, actions: WildActions,
): void {
  const rabbit = animal.species === 'rabbit';
  const villager = nearestThreat(animal, villagers.values(), 3);
  const fox = rabbit ? nearestThreat(animal, foxes, 3) : undefined;
  const threat = fox && (!villager || chebyshev(animal, fox) < chebyshev(animal, villager)) ? fox : villager;
  const movement = animal.movement;
  const next = movement?.path[movement.index];
  const safe = (point: Point): boolean => rabbit || villagerDistance(point, villagers) >= 4;
  if (threat) {
    const speed = deps.kinds.species.require(animal.species).tilesPerSecond;
    const bolting = rabbit && movement && (movement.stepDurations[movement.index] ?? Infinity) < 1000 / speed;
    if (next && (bolting || !rabbit) && chebyshev(next, threat) > chebyshev(animal, threat)) return;
    const clearance = rabbit ? 0 : villagerDistance(animal, villagers);
    const path = escapePath(animal, threat, rabbit ? deps.rng.fork(`wildlife flee ${animal.id} ${now}`).int(4, 7) : 4, walk,
      (point) => rabbit || villagerDistance(point, villagers) > clearance);
    if (path.length > 0) actions.move(path, rabbit ? 2 : 1);
    else if (next) actions.stop();
    return;
  }
  const shelter = !rabbit && (deps.clock.phase === 'day' || deps.weather.effects.seekShelter);
  if (next) {
    const goal = movement?.path.at(-1);
    if (!safe(next) || (shelter && goal && !nearTrees(deps.grid, deps.kinds, goal.x, goal.y, 1))) actions.stop();
    else return;
  }
  if (now < animal.nextAtMs) return;
  if (animal.state === 'grazing') {
    actions.mode('idle');
    animal.nextAtMs = now + actions.idleDelay();
    return;
  }
  // Fork the world's stream so ambient behaviour cannot reshuffle villagers' rolls.
  const rng = deps.rng.fork(`wildlife roam ${animal.id} ${now}`);
  if (rabbit && rng.chance(0.4)) {
    actions.mode('grazing');
    animal.nextAtMs = now + rng.int(2000, 5001);
    return;
  }
  const path = wildWalk(animal, deps, rng, walk, shelter, actions.findPath, safe);
  if (path) actions.move(path);
  else animal.nextAtMs = now + actions.idleDelay();
}
