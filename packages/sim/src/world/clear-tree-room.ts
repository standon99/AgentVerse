import { hasTag } from './kinds.js';
import type { ProtectionPolicy } from './protection.js';
import { treeSpotsCoveringTile } from './tree-room.js';
import type { WorldEditor } from './world-editor.js';

/** Clears trees whose crowns would cover a newly built tile, respecting user protection. */
export function clearTreesCoveringTile(editor: WorldEditor, protection: ProtectionPolicy, x: number, y: number): string[] {
  const removed: string[] = [];
  for (const spot of treeSpotsCoveringTile(x, y)) {
    if (!editor.grid.inBounds(spot.x, spot.y)) continue;
    const feature = editor.grid.featureAt(spot.x, spot.y);
    if (feature === undefined || feature.x !== spot.x || feature.y !== spot.y) continue;
    const kind = editor.kinds.features.require(feature.kind);
    if (hasTag(kind, 'tree') && !protection.isProtected(spot.x, spot.y, 'world')) {
      editor.changeFeature(feature, null, 'world');
      removed.push(feature.id);
    }
  }
  return removed;
}
