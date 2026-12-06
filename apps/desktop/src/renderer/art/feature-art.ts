import { cellHash } from './autotile.js';
import type { ArtTheme, AssetManifest, SpriteDefinition } from './manifest.js';

/** The art for one feature on one tile. */
export type FeatureArt =
  | { readonly type: 'sprite'; readonly id: string; readonly definition: SpriteDefinition }
  /** No sprite: an animated effect plays on the tile instead (the spring's ripple). */
  | { readonly type: 'effect'; readonly effect: string }
  | { readonly type: 'none' };

/** Salt for the variant hash, apart from the terrain's, so variants do not line up with grass patterns. */
const VARIANT_SALT = 11;

/**
 * Picks the sprite for a simulation feature kind on a tile from the art theme. Kinds with several
 * sprites ("tree": round, tall, pine...) choose by a hash of the tile, so a tree keeps its look
 * across redraws and launches, and a sapling growing up on the same tile stays recognisable.
 */
export function featureArt(manifest: AssetManifest, theme: ArtTheme, kind: string, x: number, y: number): FeatureArt {
  const options = theme.features[kind];
  if (!options || options.length === 0) {
    return { type: 'none' };
  }
  const id = options[Math.floor(cellHash(x, y, VARIANT_SALT) * options.length)] ?? options[0];
  if (id === undefined) return { type: 'none' };
  const definition = manifest.features[id];
  if (!definition) return { type: 'none' };
  if (definition.file === undefined) {
    return definition.effect ? { type: 'effect', effect: definition.effect } : { type: 'none' };
  }
  return { type: 'sprite', id, definition };
}

/** Whether a kind casts the theme's tree shadow: anything drawn with a mature or young tree sprite. */
export function castsTreeShadow(definition: SpriteDefinition): boolean {
  return definition.kind === 'tree' || definition.kind === 'young_tree';
}
