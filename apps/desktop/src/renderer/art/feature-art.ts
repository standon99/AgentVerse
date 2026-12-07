import { cellHash } from './autotile.js';
import { spriteDefinition, type ArtTheme, type AssetManifest, type GrowthFamily, type SpriteDefinition } from './manifest.js';

/** The art for one feature on one tile. */
export type FeatureArt =
  | { readonly type: 'sprite'; readonly id: string; readonly definition: SpriteDefinition }
  /** No sprite: an animated effect plays on the tile instead (the spring's ripple). */
  | { readonly type: 'effect'; readonly effect: string }
  | { readonly type: 'none' };

/** Salt for the variant hash, apart from the terrain's, so variants do not line up with grass patterns. */
const VARIANT_SALT = 11;

/** The simulation's tree kinds and the growth stage each one is. */
const GROWTH_STAGE: Readonly<Record<string, keyof GrowthFamily>> = { sapling: 'sapling', young_tree: 'young', tree: 'mature' };

/** Which tree species a tile grows: the same on every stage, so a sapling becomes its own kind of tree. */
export function growthFamily(theme: ArtTheme, x: number, y: number, variant?: number): GrowthFamily | undefined {
  const families = theme.growthFamilies;
  if (!families || families.length === 0) return undefined;
  return families[pictureIndex(families.length, x, y, variant)];
}

/**
 * Picks a feature's picture from its fixed variant, using the original tile hash for older features.
 */
export function featureArt(manifest: AssetManifest, theme: ArtTheme, kind: string, x: number, y: number, variant?: number): FeatureArt {
  const stage = GROWTH_STAGE[kind];
  const family = stage ? growthFamily(theme, x, y, variant) : undefined;
  const options = family && stage ? [family[stage]] : theme.features[kind];
  if (!options || options.length === 0) {
    return { type: 'none' };
  }
  const id = options[pictureIndex(options.length, x, y, variant)] ?? options[0];
  if (id === undefined) return { type: 'none' };
  const definition = spriteDefinition(manifest, id);
  if (!definition) return { type: 'none' };
  if (definition.file === undefined) {
    return definition.effect ? { type: 'effect', effect: definition.effect } : { type: 'none' };
  }
  return { type: 'sprite', id, definition };
}

function pictureIndex(length: number, x: number, y: number, variant?: number): number {
  return variant === undefined ? Math.floor(cellHash(x, y, VARIANT_SALT) * length) : variant % length;
}

/** Whether a sprite is drawn as a mature or young tree. */
export function castsTreeShadow(definition: SpriteDefinition): boolean {
  return definition.kind === 'tree' || definition.kind === 'young_tree';
}

/** Picks the shadow for a tree, with the theme's shadow as the default. */
export function treeShadowId(definition: SpriteDefinition, theme: ArtTheme): string | undefined {
  return castsTreeShadow(definition) ? definition.shadow ?? theme.treeShadow : undefined;
}
