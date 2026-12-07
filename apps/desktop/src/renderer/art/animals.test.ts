import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { animalFrame, animalPlacement, animalPose, animalShadow, facing, pickVariant, stripFrame, PECK_MS } from './animals.js';
import { readManifest, type AnimalDefinition, type SheetDirection } from './manifest.js';

const repo = resolve(import.meta.dirname, '../../../../..');
const manifest = readManifest(JSON.parse(readFileSync(resolve(repo, 'assets/manifest.json'), 'utf8')));
const animals = manifest.animals ?? {};

interface Reference {
  animalFrame: (animal: unknown, animation: string, direction: string, ms: number, variant?: string) => unknown;
  animalPlacement: (animal: unknown, x: number, y: number) => unknown;
  animalShadow: (animal: unknown, direction: string) => unknown;
  pickVariant: (animal: unknown, id: string, allowed?: readonly string[]) => string;
  facing: (dx: number, dy: number, previous?: string) => string;
  stripFrame: (entry: unknown, ms: number) => unknown;
}
async function reference(): Promise<Reference> {
  return (await import(/* @vite-ignore */ pathToFileURL(resolve(repo, 'tools/asset-pipeline/runtime/animals.mjs')).href)) as Reference;
}

const DIRECTIONS: readonly SheetDirection[] = ['n', 'w', 's', 'e'];
const TIMES = [-50, 0, 1, 99, 110, 149, 150, 151, 199, 200, 399, 400, 650, 651, 1000, 1299, 1300, 2500, 12345, 99999];

describe('animals, ported from the reference', () => {
  it('has art for every species the simulation has', () => {
    for (const species of ['chicken', 'sheep', 'cow', 'dog', 'cat', 'duck', 'rabbit', 'fox']) {
      expect(animals[species], species).toBeDefined();
      expect(manifest.themes['medieval']?.animals?.[species], species).toBeDefined();
    }
  });

  it('pick the same frame as the reference for every animation, direction, variant and time', async () => {
    const ref = await reference();
    for (const [id, animal] of Object.entries(animals)) {
      for (const animation of Object.keys(animal.animations)) {
        for (const direction of DIRECTIONS) {
          for (const variant of [undefined, ...Object.keys(animal.variants)]) {
            for (const ms of TIMES) {
              expect(animalFrame(animal, animation, direction, ms, variant), `${id} ${animation} ${direction} ${variant} ${ms}`).toEqual(ref.animalFrame(animal, animation, direction, ms, variant));
            }
          }
        }
      }
    }
  });

  it('refuse what the reference refuses', () => {
    const cow = animals['cow'] as AnimalDefinition;
    expect(() => animalFrame(cow, 'fly', 's', 0)).toThrow();
    expect(() => animalFrame(cow, 'walk', 'x' as SheetDirection, 0)).toThrow();
    expect(() => animalFrame(cow, 'walk', 's', 0, 'blue')).toThrow();
  });

  it('place, shadow, face and pick like the reference', async () => {
    const ref = await reference();
    for (const [id, animal] of Object.entries(animals)) {
      for (const [x, y] of [[0, 0], [100.4, 200.6], [333, 71.5]] as const) expect(animalPlacement(animal, x, y), id).toEqual(ref.animalPlacement(animal, x, y));
      for (const direction of DIRECTIONS) expect(animalShadow(animal, direction), id).toEqual(ref.animalShadow(animal, direction));
      for (let i = 0; i < 60; i++) {
        expect(pickVariant(animal, `animal-${i}`), id).toBe(ref.pickVariant(animal, `animal-${i}`));
        expect(pickVariant(animal, `animal-${i}`, manifest.themes['medieval']?.animals?.[id]?.variants), id).toBe(ref.pickVariant(animal, `animal-${i}`, manifest.themes['medieval']?.animals?.[id]?.variants));
      }
    }
    for (const [dx, dy] of [[0, 0], [-3, 1], [2, 2], [1, -5], [0, 4], [-2, -2]] as const) {
      for (const previous of ['n', 's', 'e'] as const) expect(facing(dx, dy, previous)).toBe(ref.facing(dx, dy, previous));
    }
    expect(facing(0, 0)).toBe(ref.facing(0, 0));
  });

  it('time the fountain strip like the reference', async () => {
    const ref = await reference();
    const fountain = manifest.props?.['fountain'];
    expect(fountain?.frames).toBe(3);
    for (const ms of TIMES) expect(stripFrame({ frames: fountain?.frames, frameSize: fountain?.frameSize as [number, number], frameMs: fountain?.frameMs }, ms)).toEqual(ref.stripFrame(fountain, ms));
  });

  it('keep a variant stable and within the theme list', () => {
    const dog = animals['dog'] as AnimalDefinition;
    const allowed = manifest.themes['medieval']?.animals?.['dog']?.variants ?? [];
    expect(pickVariant(dog, 'dog-1', allowed)).toBe(pickVariant(dog, 'dog-1', allowed));
    for (let i = 0; i < 30; i++) expect(allowed).toContain(pickVariant(dog, `dog-${i}`, allowed));
    expect(new Set(Array.from({ length: 40 }, (_, i) => pickVariant(dog, `dog-${i}`, allowed))).size).toBe(allowed.length);
  });
});

describe('what an animal is doing', () => {
  const at = { moving: false, grazing: false, onWater: false, nowMs: 5000, stateSinceMs: 4000, phaseMs: 120 };
  const duck = animals['duck'] as AnimalDefinition;
  const chicken = animals['chicken'] as AnimalDefinition;
  const cow = animals['cow'] as AnimalDefinition;

  it('walks, stands and grazes', () => {
    expect(animalPose(cow, { ...at, moving: true })).toMatchObject({ animation: 'walk', shadowless: false });
    expect(animalPose(cow, at)).toMatchObject({ animation: 'idle', shadowless: false });
    expect(animalPose(cow, { ...at, grazing: true })).toMatchObject({ animation: 'graze', ms: 1000 });
  });

  it('starts walk and idle at its own beat, so a flock is not in step', () => {
    expect(animalPose(cow, { ...at, phaseMs: 0 }).ms).not.toBe(animalPose(cow, { ...at, phaseMs: 300 }).ms);
  });

  it('swims on water with no shadow, and dabbles for a graze there', () => {
    expect(animalPose(duck, { ...at, onWater: true, moving: true })).toMatchObject({ animation: 'swim', shadowless: true });
    expect(animalPose(duck, { ...at, onWater: true })).toMatchObject({ animation: 'swim', shadowless: true });
    expect(animalPose(duck, { ...at, onWater: true, grazing: true })).toMatchObject({ animation: 'dabble', shadowless: true });
    expect(animalPose(duck, { ...at, moving: true })).toMatchObject({ animation: 'walk', shadowless: false });
    // An animal with no swimming frames never swims, wet tile or not.
    expect(animalPose(cow, { ...at, onWater: true }).animation).toBe('idle');
  });

  it('pecks by alternating the graze and idle frames', () => {
    const first = animalPose(chicken, { ...at, grazing: true, nowMs: 4000 });
    const second = animalPose(chicken, { ...at, grazing: true, nowMs: 4000 + PECK_MS });
    const third = animalPose(chicken, { ...at, grazing: true, nowMs: 4000 + 2 * PECK_MS });
    expect([first.animation, first.idleFrame]).toEqual(['graze', false]);
    expect([second.animation, second.idleFrame]).toEqual(['idle', true]);
    expect([third.animation, third.idleFrame]).toEqual(['graze', false]);
  });
});
