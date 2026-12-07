import { describe, expect, it } from 'vitest';
import { chebyshev } from '../core/geometry.js';
import type { SimEvent } from '../events.js';
import { runUntil, sketchWorld, type SketchOptions } from '../testing/sketch-world.js';
import { World } from '../world.js';
import { MAX_ANIMALS } from './species.js';

const field = (width: number, height: number): SketchOptions => ({
  rows: Array.from({ length: height }, () => '.'.repeat(width)), seed: 47,
});

function add(world: World, species: string, x: number, y: number): string {
  expect(world.place({ placeable: species, at: { x, y }, source: 'user' }).accepted).toBe(true);
  return world.animals().at(-1)!.id;
}

function count(world: World, species: string): number {
  return world.animals().filter((animal) => animal.species === species).length;
}

function trackWalks(world: World, id: string): Extract<SimEvent, { type: 'animalMovementPlanned' }>[] {
  const plans: Extract<SimEvent, { type: 'animalMovementPlanned' }>[] = [];
  world.on((event) => {
    if (event.type === 'animalMovementPlanned' && event.animalId === id) plans.push(event);
  });
  return plans;
}

describe('wildlife', () => {
  it('places and removes each wild species in Creative, with species-specific terrain', () => {
    const world = sketchWorld({ rows: ['.............', '._#^:FWT..S..', '.......h.....', '.............', '.""".........'] });
    for (const species of ['rabbit', 'fox']) {
      expect(world.kinds.species.get(species)?.wild).toBe(true);
      const id = add(world, species, 0, 0);
      expect(world.applyUserEdit({ type: 'removeAnimal', id }).ok).toBe(true);
      for (const [x, y] of [[2, 1], [3, 1], [4, 1], [5, 1], [6, 1], [7, 2], [10, 1]] as const) {
        expect(world.previewPlacement({ placeable: species, at: { x, y }, source: 'user' }).ok, `${species} at ${x},${y}`).toBe(false);
      }
    }
    add(world, 'rabbit', 1, 4);
    add(world, 'fox', 1, 1);
    expect(world.previewPlacement({ placeable: 'rabbit', at: { x: 1, y: 1 }, source: 'user' }).ok).toBe(false);
    world.applyUserEdit({ type: 'setGround', x: 11, y: 4, ground: 'meadow' });
    add(world, 'rabbit', 11, 4);
  });

  it('does not offer wild animals to villagers for tending', () => {
    const world = sketchWorld({ ...field(12, 12), villagers: { mia: [2, 2] } });
    add(world, 'rabbit', 5, 5);
    add(world, 'fox', 6, 6);
    expect(world.submitIntent({ villagerId: 'mia', actionId: 'tend_animals', source: 'user' })).toMatchObject({ accepted: false });
  });

  it.each([[20, 15, 1, 0], [40, 30, 4, 1], [60, 50, 8, 2]])('fills a %i by %i field to its targets', (width, height, rabbits, foxes) => {
    const world = sketchWorld(field(width, height));
    const farm = add(world, 'chicken', 5, 5);
    world.step(11_999);
    expect(world.animals()).toHaveLength(1);
    world.step(1);
    const newcomer = world.animals().at(-1)!;
    expect(newcomer.species).toBe('rabbit');
    expect([newcomer.x === 0, newcomer.y === 0, newcomer.x === width - 1, newcomer.y === height - 1]).toContain(true);
    world.step(108_000);
    expect(count(world, 'rabbit')).toBe(rabbits);
    expect(count(world, 'fox')).toBe(foxes);
    world.step(120_000);
    expect(world.animals()).toHaveLength(1 + rabbits + foxes);
    expect(world.animals()[0]).toMatchObject({ id: farm, species: 'chicken', home: { x: 5, y: 5 } });
  });

  it('uses free cap slots without replacing any farm animal', () => {
    const world = sketchWorld(field(40, 30));
    const farm = Array.from({ length: MAX_ANIMALS - 1 }, (_, index) => add(world, 'chicken', index, 15));
    world.step(120_000);
    expect(world.animals()).toHaveLength(MAX_ANIMALS);
    expect(world.animals().filter((animal) => animal.species === 'chicken').map((animal) => animal.id)).toEqual(farm);
  });

  it.each(['villager', 'fox'])('bolts away from a %s at twice the hop speed, then pauses', (threat) => {
    const world = sketchWorld({ ...field(18, 18), ...(threat === 'villager' ? { villagers: { mia: [5, 8] } } : {}) });
    if (threat === 'fox') add(world, 'fox', 5, 8);
    const id = add(world, 'rabbit', 8, 8);
    const plans = trackWalks(world, id);
    world.step(100);
    const plan = plans[0]!;
    expect(plan.steps.length).toBeGreaterThanOrEqual(4);
    expect(plan.steps.length).toBeLessThanOrEqual(6);
    for (const [index, step] of plan.steps.entries()) {
      expect(step).toEqual({ x: 9 + index, y: 8, atMs: 100 + (index + 1) * Math.round(1000 / 3.6) });
    }
    world.step(2000);
    expect(world.animals().find((animal) => animal.id === id)).toMatchObject({ state: 'idle', next: null });
  });

  it('slips away from a nearby villager, never approaching within four tiles on its own', () => {
    const world = sketchWorld({ ...field(18, 18), clock: { startHour: 20 }, villagers: { mia: [5, 8] } });
    const id = add(world, 'fox', 7, 8);
    const plans = trackWalks(world, id);
    world.step(100);
    const plan = plans[0]!;
    expect(plan.steps.map((step) => step.x)).toEqual([8, 9, 10, 11]);
    expect(plan.steps[0]?.atMs).toBe(600);
    world.step(500);
    for (let tick = 0; tick < 50; tick++) {
      world.step(100);
      const fox = world.animals().find((animal) => animal.id === id)!;
      if (tick > 5) expect(chebyshev(fox, { x: 5, y: 8 })).toBeGreaterThanOrEqual(4);
    }
  });

  it.each(['day', 'storm'] as const)('finds tree cover and stays there in %s', (shelter) => {
    const rows = field(17, 17).rows.map((row, y) => y === 8 ? '.........T.......' : row);
    const world = sketchWorld({ rows, seed: 1, clock: { startHour: shelter === 'day' ? 9 : 21 } });
    world.setWeather(shelter === 'storm' ? 'storm' : 'clear', 90_000);
    const id = add(world, 'fox', 5, 8);
    const fox = () => world.animals().find((animal) => animal.id === id)!;
    runUntil(world, () => chebyshev(fox(), { x: 9, y: 8 }) <= 1 && fox().state === 'idle', 25_000);
    const sheltered = fox();
    world.step(45_000);
    expect(fox()).toEqual(sheltered);
    world.setWeather('clear', 90_000);
    if (shelter === 'storm') runUntil(world, () => fox().state === 'walking', 25_000);
  });

  it('replays a seed and restores wild animals including their next movements and arrivals', () => {
    const run = (restore: boolean): string => {
      let world = sketchWorld({ ...field(40, 30), villagers: { mia: [4, 8] } });
      add(world, 'rabbit', 7, 8);
      add(world, 'fox', 8, 13);
      world.step(127);
      if (restore) {
        const snapshot = JSON.parse(JSON.stringify(world.snapshot()));
        world = World.restore(snapshot);
        expect(world.snapshot().animals).toEqual(snapshot.animals);
      }
      world.step(87_000);
      return JSON.stringify(world.snapshot());
    };
    const baseline = run(false);
    expect(run(true)).toBe(baseline);
    expect(run(false)).toBe(baseline);
  });

  it('loads old livestock unchanged and waits for the next arrival', () => {
    const world = sketchWorld(field(20, 15));
    const hen = add(world, 'chicken', 2, 2);
    const restored = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
    expect(restored.animals()).toEqual(world.animals());
    restored.step(11_999);
    expect(restored.animals().map((animal) => animal.id)).toEqual([hen]);
    restored.step(1);
    expect(restored.animals().map((animal) => animal.species)).toEqual(['chicken', 'rabbit']);
  });
});
