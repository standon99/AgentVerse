import { describe, expect, it } from 'vitest';
import type { WorldAnimal, WorldView } from '@agentverse/protocol';
import { WorldState } from './world-state.js';

const hen: WorldAnimal = { id: 'a1', species: 'chicken', x: 2, y: 2, facing: 's', movement: null, state: 'idle', sinceMs: 0, held: false };
const view: WorldView = {
  seed: '1',
  width: 10,
  height: 10,
  timeMs: 0,
  dayPhase: 'day',
  weather: 'clear',
  weatherHeld: false,
  mode: 'creative',
  resources: { wood: 0, stone: 0 },
  ground: Array.from({ length: 100 }, () => 'grass'),
  water: Array.from({ length: 100 }, () => 0),
  features: [],
  villagers: [],
  animals: [hen],
  featureKinds: [],
  centre: { x: 5, y: 5 },
};

function loaded(): WorldState {
  const state = new WorldState(() => 0);
  state.load(view);
  return state;
}

describe('WorldState animals', () => {
  it('loads them and follows added and removed, telling listeners', () => {
    const state = loaded();
    let calls = 0;
    state.subscribe({ animals: () => calls++ });
    expect([...state.animals()].map((a) => a.id)).toEqual(['a1']);
    state.apply({ timeMs: 10, changes: [{ type: 'animal-added', animal: { ...hen, id: 'a2', species: 'cow' } }] });
    expect(state.animal('a2')?.species).toBe('cow');
    state.apply({ timeMs: 20, changes: [{ type: 'animal-removed', animalId: 'a1' }] });
    expect(state.animal('a1')).toBeUndefined();
    expect(calls).toBe(2);
  });

  it('walks along a plan as villagers do, and keeps the state it was told', () => {
    const state = loaded();
    state.apply({
      timeMs: 0,
      changes: [
        { type: 'animal-movement', animalId: 'a1', plan: { startMs: 0, from: { x: 2, y: 2 }, steps: [{ x: 3, y: 2, atMs: 600 }] } },
        { type: 'animal-state', animalId: 'a1', state: 'walking', at: { x: 2, y: 2 }, facing: 'e', atMs: 0 },
      ],
    });
    const track = state.animal('a1');
    expect(track?.state).toBe('walking');
    expect(track?.motion.sample(300)).toMatchObject({ x: 2.5, y: 2, moving: true, facing: 'e' });
    state.apply({ timeMs: 700, changes: [{ type: 'animal-state', animalId: 'a1', state: 'grazing', at: { x: 3, y: 2 }, facing: 'n', atMs: 650 }] });
    expect(track).toMatchObject({ state: 'grazing', stateSinceMs: 650 });
    expect(track?.motion.sample(900)).toMatchObject({ x: 3, y: 2, moving: false, facing: 'n' });
  });

  it('stops a fox on its current tile when its route is cancelled', () => {
    const state = loaded();
    const animalId = 'a2';
    state.apply({ timeMs: 0, changes: [
      { type: 'animal-added', animal: { ...hen, id: animalId, species: 'fox' } },
      { type: 'animal-movement', animalId, plan: { startMs: 0, from: { x: 2, y: 2 }, steps: [{ x: 3, y: 2, atMs: 600 }] } },
    ] });
    state.apply({ timeMs: 300, changes: [
      { type: 'animal-movement', animalId, plan: { startMs: 300, from: { x: 2, y: 2 }, steps: [] } },
    ] });
    expect(state.animal(animalId)?.motion.sample(1000)).toMatchObject({ x: 2, y: 2, moving: false });
  });

  it('stops where it is when picked up, and stands where it is put down', () => {
    const state = loaded();
    state.apply({ timeMs: 0, changes: [{ type: 'animal-movement', animalId: 'a1', plan: { startMs: 0, from: { x: 2, y: 2 }, steps: [{ x: 3, y: 2, atMs: 600 }] } }] });
    state.apply({ timeMs: 10, changes: [{ type: 'animal-held', animalId: 'a1', held: true, at: { x: 2, y: 2 } }] });
    expect(state.animal('a1')?.held).toBe(true);
    expect(state.animal('a1')?.motion.sample(500)).toMatchObject({ x: 2, y: 2, moving: false });
    state.apply({ timeMs: 20, changes: [{ type: 'animal-placed', animalId: 'a1', at: { x: 6, y: 7 } }, { type: 'animal-held', animalId: 'a1', held: false, at: { x: 6, y: 7 } }] });
    expect(state.animal('a1')?.held).toBe(false);
    expect(state.animal('a1')?.motion.sample(900)).toMatchObject({ x: 6, y: 7 });
  });

  it('moves one the world displaced', () => {
    const state = loaded();
    state.apply({ timeMs: 0, changes: [{ type: 'animal-displaced', animalId: 'a1', to: { x: 4, y: 4 } }] });
    expect(state.animal('a1')?.motion.sample(0)).toMatchObject({ x: 4, y: 4 });
  });
});
