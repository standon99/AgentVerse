import type { SimServices } from '../actions/sim-services.js';
import { ORTHOGONAL, type Point } from '../core/geometry.js';
import { MAX_ANIMALS } from './species.js';
import { isWildMeadow, nearTrees, nearestThreat } from './wild-behaviour.js';

export const WILD_ARRIVAL_MS = 12_000;

function firstStep(sim: SimServices, species: string, from: Point, clearance: number): Point | undefined {
  const { animals, grid, kinds, villagers } = sim;
  const edgeDistance = (x: number, y: number): number => Math.min(x, y, grid.width - 1 - x, grid.height - 1 - y);
  const edge = edgeDistance(from.x, from.y) === 0;
  const sheltered = species === 'fox' && nearTrees(grid, kinds, from.x, from.y, 1);
  for (const { dx, dy } of ORTHOGONAL) {
    const x = from.x + dx;
    const y = from.y + dy;
    if (!animals.canStand(species, x, y) || (edge && edgeDistance(x, y) === 0)) continue;
    if (sheltered && !nearTrees(grid, kinds, x, y, 1)) continue;
    const to = { x, y };
    if (!nearestThreat(to, villagers.values(), clearance)) return to;
  }
  return undefined;
}

const populations = [
  { species: 'rabbit', tilesPerAnimal: 300, max: 8, clearance: 3 },
  { species: 'fox', tilesPerAnimal: 1200, max: 2, clearance: 4 },
] as const;

/** Up to one newcomer per visit, with the least-filled population first. */
export function replenishWildAnimals(sim: SimServices, at: number): void {
  const { animals, grid, kinds, villagers } = sim;
  if (animals.count >= MAX_ANIMALS) return;
  const counts = animals.countsBySpecies();
  if (populations.every(({ species, max }) => (counts.get(species) ?? 0) >= max)) return;
  let meadow = 0;
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (grid.waterAt(x, y) === 0 && isWildMeadow(grid.groundAt(x, y))) meadow++;
    }
  }
  const vacancies = populations.flatMap((population) => {
    const { species, tilesPerAnimal, max } = population;
    const target = Math.min(max, Math.floor(meadow / tilesPerAnimal));
    const count = counts.get(species) ?? 0;
    return count < target && animals.species(species)?.wild ? [{ ...population, fraction: count / target }] : [];
  }).sort((a, b) => a.fraction - b.fraction);
  if (vacancies.length === 0) return;
  const rng = sim.rng.fork(`wildlife arrival ${at}`);
  const occupied = animals.list();
  for (const { species, clearance } of vacancies) {
    let chosen: Point | undefined;
    let entries = 0;
    let woodland = false;
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        if (!animals.canStand(species, x, y)) continue;
        const edge = x === 0 || y === 0 || x === grid.width - 1 || y === grid.height - 1;
        const byTrees = nearTrees(grid, kinds, x, y, 1);
        if ((!edge && !byTrees) || (woodland && !byTrees)) continue;
        const point = { x, y };
        if (nearestThreat(point, villagers.values(), clearance) || nearestThreat(point, occupied, 1)) continue;
        if (species === 'fox' && byTrees && !woodland) {
          woodland = true;
          entries = 0;
        }
        if (rng.int(0, ++entries) === 0) chosen = point;
      }
    }
    if (chosen) {
      animals.add(species, chosen, firstStep(sim, species, chosen, clearance));
      return;
    }
  }
}
