import type { SeededRandom } from '../core/random.js';
import type { FeatureKind } from './kinds.js';

/** Variants are whole numbers from 0 up to (not including) this. The art picks a picture by `variant % pictures`. */
export const FEATURE_VARIANT_LIMIT = 1000;

/** Tags of the natural things that come in several pictures (trees, rocks, flowers, bushes). */
const PICTURE_TAGS: readonly string[] = ['tree', 'stump', 'rock', 'bush', 'plant', 'decoration'];
/** Tags of things somebody built or defined: one look each, so they get no variant. */
const SINGLE_LOOK_TAGS: readonly string[] = ['built', 'site', 'custom', 'placeholder'];

/** Whether a variant is something a feature may carry: a whole number in range. */
export function isFeatureVariant(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < FEATURE_VARIANT_LIMIT;
}

/** Whether features of this kind get a variant when they come into being. */
export function takesVariant(kind: FeatureKind): boolean {
  return kind.tags.some((tag) => PICTURE_TAGS.includes(tag)) && !kind.tags.some((tag) => SINGLE_LOOK_TAGS.includes(tag));
}

/**
 * A variant for the feature with this id, from the seeded source. A fork is used so that drawing
 * it leaves the main sequence alone: placing a flower does not change what weather comes next.
 */
export function drawVariant(rng: SeededRandom, featureId: string): number {
  return rng.fork(`variant:${featureId}`).int(0, FEATURE_VARIANT_LIMIT);
}
