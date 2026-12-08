import type { WorldFeature } from '@agentverse/protocol';
import { featureArt } from './feature-art.js';
import type { ArtTheme, AssetManifest, BridgeConnector, ConstructionConnector, DamConnector, GateConnector, MaskConnector, SpriteDefinition } from './manifest.js';
import { spriteDefinition } from './manifest.js';
import { bridgePieces, connectorPiece, constructionPiece, damPiece, gatePiece } from './town-pieces.js';

/** What stands around a feature, which decides how walls, gates, bridges and construction sites look. */
export interface Surroundings {
  /** The feature kind on a tile, or null. Every tile of a multi-tile feature reports it. */
  kindAt(x: number, y: number): string | null;
  /** The id of the feature on a tile, or null. */
  idAt(x: number, y: number): string | null;
  waterAt(x: number, y: number): number;
  damGroupAt?(x: number, y: number): string | undefined;
}

/** One sprite of a feature, to be drawn anchored on a tile (see assets/README.md "World sprites"). */
export interface SpritePart {
  readonly id: string;
  readonly definition: SpriteDefinition;
  /** The tile the sprite's anchor sits on (bottom-centre of it). */
  readonly tileX: number;
  readonly tileY: number;
  /** `deck`: drawn with the ground, under villagers. `sorted`: depth-sorted with villagers. */
  readonly layer: 'deck' | 'sorted';
  /** Sorts by its own tile's top edge, not its sort line: low things villagers walk through (crops). */
  readonly groundLevel: boolean;
}

/** Features whose picture depends on their neighbours or on the water, so they are redrawn when those change. */
export const CONTEXTUAL_KINDS: ReadonlySet<string> = new Set(['wall', 'fence', 'gate', 'bridge', 'dam', 'construction_site']);

/** The construction stage to show at a progress (0 to 1): a third each. */
export function constructionStage(stages: readonly string[], progress: number): string {
  const index = Math.min(stages.length - 1, Math.max(0, Math.floor(progress * stages.length)));
  return stages[index] ?? 'staked';
}

/**
 * The sprites a feature is drawn with. Pure: the same feature and surroundings give the same parts.
 * - walls, fences, gates: one piece chosen by the neighbours that link to it;
 * - bridges: deck and rail pieces by the water around, with a landing on each bank;
 * - construction sites: one piece per footprint tile, linked to the site's own tiles, at the stage
 *   that progress reaches, with the materials pile inside a building site;
 * - everything else: the theme's sprite, placed by its footprint origin (the bottom-left footprint
 *   tile of a building, the tile itself for a tree).
 */
export function featureParts(manifest: AssetManifest, theme: ArtTheme, feature: WorldFeature, around: Surroundings, artOrigin: { x: number; y: number } = feature): SpritePart[] {
  const part = (id: string | undefined, tileX: number, tileY: number, layer: SpritePart['layer'] = 'sorted'): SpritePart[] => {
    const definition = id === undefined ? undefined : spriteDefinition(manifest, id);
    if (id === undefined || !definition || definition.file === undefined) return [];
    return [{ id, definition, tileX, tileY, layer, groundLevel: definition.kind?.startsWith('crop_') === true }];
  };
  const connector = (kind: string): unknown => {
    const id = theme.connectors?.[kind];
    return id === undefined ? undefined : manifest.connectors?.[id];
  };
  const { x, y } = feature;
  const w = feature.w ?? 1;
  const h = feature.h ?? 1;

  if (feature.kind === 'bench' && w === 1 && manifest.props?.bench_short) return part('bench_short', x, y);
  switch (feature.kind) {
    case 'wall':
    case 'fence': {
      const c = connector(feature.kind) as MaskConnector | undefined;
      return c ? part(connectorPiece(c, around.kindAt, x, y), x, y) : [];
    }
    case 'gate': {
      const c = connector('gate') as GateConnector | undefined;
      return c ? part(gatePiece(c, around.kindAt, x, y), x, y) : [];
    }
    case 'dam': {
      const c = connector('dam') as DamConnector | undefined;
      if (!c) return [];
      const axis = feature.dam?.axis ?? 'row';
      const dx = axis === 'row' ? 1 : 0;
      const dy = axis === 'column' ? 1 : 0;
      const sameDam = (a: number, b: number): boolean => feature.dam !== undefined && feature.damGroup !== undefined && around.damGroupAt?.(a, b) === feature.damGroup;
      const { piece } = damPiece({
        axis, spillway: feature.dam?.spillway ?? true,
        hasBefore: sameDam(x - dx, y - dy), hasAfter: sameDam(x + dx, y + dy),
      });
      return part(c.pieces[axis][piece], x, y);
    }
    case 'bridge': {
      const c = connector('bridge') as BridgeConnector | undefined;
      if (!c) return [];
      const { pieces } = bridgePieces(c, (a, b) => around.kindAt(a, b) === 'bridge', (a, b) => around.waterAt(a, b) > 0, x, y);
      return pieces.flatMap((p) => part(p.id, x + p.dx, y + p.dy, p.layer === 'deck' ? 'deck' : 'sorted'));
    }
    case 'construction_site': {
      const c = connector('construction_site') as ConstructionConnector | undefined;
      if (!c) return [];
      const stage = constructionStage(c.stages, feature.site?.progress ?? 0);
      const sameSite = (a: number, b: number): boolean => around.idAt(a, b) === feature.id;
      const out: SpritePart[] = [];
      for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) out.push(...part(constructionPiece(c, stage, sameSite, x + dx, y + dy), x + dx, y + dy));
      }
      // A building site has its lumber and crate inside it; a stretch of road or a farm plot does not.
      if (feature.site?.feature != null && w * h >= 2) out.push(...part(c.pile, x + w - 1, y + h - 1));
      return out;
    }
  }

  const art = featureArt(manifest, theme, feature.kind, artOrigin.x, artOrigin.y, feature.variant);
  if (art.type !== 'sprite') return [];
  const [originX, originY] = footprintOrigin(art.definition, feature);
  return part(art.id, originX, originY);
}

export function seatFallbackParts(manifest: AssetManifest, feature: WorldFeature): SpritePart[] {
  const parts: SpritePart[] = [];
  const width = feature.w ?? 1;
  for (let column = 0; column < width; column += 2) {
    const id = width - column === 1 ? 'bench_short' : 'bench';
    const definition = manifest.props?.[id];
    if (definition) parts.push({ id, definition, tileX: feature.x + column,
      tileY: feature.y + (feature.h ?? 1) - 1, layer: 'sorted', groundLevel: false });
  }
  return parts;
}

/**
 * The tile a sprite's anchor sits on. The art's footprint is relative to its origin (a building's
 * bottom-left tile, or the walkable tile in front of a door for the older houses), the simulation's
 * is top-left; the two are lined up by the footprint's left edge and bottom row.
 */
export function footprintOrigin(definition: SpriteDefinition, feature: WorldFeature): [number, number] {
  const h = feature.h ?? 1;
  const tiles = definition.footprint ?? [];
  const minDx = tiles.length > 0 ? Math.min(...tiles.map((t) => t[0])) : 0;
  const maxDy = tiles.length > 0 ? Math.max(...tiles.map((t) => t[1])) : 0;
  return [feature.x - minDx, feature.y + h - 1 - maxDy];
}
