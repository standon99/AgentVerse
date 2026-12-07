/**
 * A kind of animal, as data. Stock species live here; a theme can register more in the species
 * registry without touching simulation code.
 */
export interface SpeciesDefinition {
  readonly id: string;
  readonly title: string;
  /** Walking speed in tiles per simulated second on open ground (a step of cost 1). */
  readonly tilesPerSecond: number;
  /** How far from its home tile it roams, in tiles (king-move distance). */
  readonly roam: number;
  /** May enter shallow and deep water, and prefers it. */
  readonly swims: boolean;
  /** Roams freely and cannot be tended. */
  readonly wild?: boolean;
}

export const STOCK_SPECIES: readonly SpeciesDefinition[] = [
  { id: 'chicken', title: 'Chicken', tilesPerSecond: 1.3, roam: 3, swims: false },
  { id: 'sheep', title: 'Sheep', tilesPerSecond: 1, roam: 5, swims: false },
  { id: 'cow', title: 'Cow', tilesPerSecond: 0.8, roam: 5, swims: false },
  { id: 'dog', title: 'Dog', tilesPerSecond: 2.4, roam: 10, swims: false },
  { id: 'cat', title: 'Cat', tilesPerSecond: 1.8, roam: 8, swims: false },
  { id: 'duck', title: 'Duck', tilesPerSecond: 1.2, roam: 6, swims: true },
  { id: 'rabbit', title: 'Rabbit', tilesPerSecond: 1.8, roam: 2, swims: false, wild: true },
  { id: 'fox', title: 'Fox', tilesPerSecond: 2, roam: 5, swims: false, wild: true },
];

/** Most animals the world holds at once. */
export const MAX_ANIMALS = 40;
