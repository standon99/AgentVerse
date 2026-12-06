import type { Point } from '../core/geometry.js';
import type { FeatureKind, KindRegistries } from './kinds.js';
import type { MapView } from './map-view.js';

export const CROWN = { side: 1, up: 4 } as const;

interface TreeMap extends Pick<MapView, 'inBounds' | 'groundAt'> {
  readonly featureAt: (x: number, y: number) => { readonly kind: string } | undefined;
}

export interface TreeRoomView extends TreeMap {
  readonly featureKind: (id: string) => Pick<FeatureKind, 'tags' | 'label'> | undefined;
}

/** Supplies the terrain and kind details needed to check a tree's crown. */
export function treeRoomView(map: TreeMap, kinds: Pick<KindRegistries, 'features'>): TreeRoomView {
  return {
    inBounds: (x, y) => map.inBounds(x, y),
    groundAt: (x, y) => map.groundAt(x, y),
    featureAt: (x, y) => map.featureAt(x, y),
    featureKind: (id) => kinds.features.get(id),
  };
}

function crownOffsetTiles(x: number, y: number, direction: -1 | 1): Point[] {
  const tiles: Point[] = [];
  for (let row = 0; row <= CROWN.up; row++) {
    const tileY = y + row * direction;
    if (row > 0) tiles.push({ x, y: tileY });
    for (let column = 1; column <= CROWN.side; column++) {
      tiles.push({ x: x - column, y: tileY }, { x: x + column, y: tileY });
    }
  }
  return tiles;
}

/** The tiles north and to either side that a grown tree would cover. */
export function crownTiles(x: number, y: number): Point[] {
  return crownOffsetTiles(x, y, -1);
}

/** The possible trunk positions whose crowns would cover this tile. */
export function treeSpotsCoveringTile(x: number, y: number): Point[] {
  return crownOffsetTiles(x, y, 1);
}

/** Finds the nearest road, building or site that a grown tree would cover. */
export function whatTreeWouldCover(view: TreeRoomView, x: number, y: number): (Point & { label: string }) | null {
  for (const tile of crownTiles(x, y)) {
    if (!view.inBounds(tile.x, tile.y)) continue;
    if (view.groundAt(tile.x, tile.y) === 'road') return { ...tile, label: 'the road' };
    const feature = view.featureAt(tile.x, tile.y);
    const kind = feature === undefined ? undefined : view.featureKind(feature.kind);
    if (kind?.tags.includes('built') || kind?.tags.includes('site')) return { ...tile, label: `the ${kind.label}` };
  }
  return null;
}

/** One sentence warning that a tree at this tile will grow over something, or null when its crown has room. */
export function treeAdvice(view: TreeRoomView, x: number, y: number): string | null {
  const covered = whatTreeWouldCover(view, x, y);
  return covered === null ? null : `A tree here will grow over ${covered.label} at ${covered.x},${covered.y}.`;
}
