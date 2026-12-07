import type { Point } from '../core/geometry.js';
import type { SimServices } from '../actions/sim-services.js';
import { hasTag } from '../world/kinds.js';

/** Thin a stand first and leave a lone mature tree until the other choices are exhausted. */
export function woodPreference(tree: Point, sim: SimServices): number {
  let close = 0;
  let nearby = 0;
  for (let dy = -5; dy <= 5; dy++) {
    for (let dx = -5; dx <= 5; dx++) {
      const distance = Math.max(Math.abs(dx), Math.abs(dy));
      if (distance === 0) continue;
      const x = tree.x + dx;
      const y = tree.y + dy;
      if (!sim.grid.inBounds(x, y)) continue;
      const feature = sim.grid.featureAt(x, y);
      if (feature === undefined || feature.x !== x || feature.y !== y) continue;
      const kind = sim.kinds.features.get(feature.kind);
      if (kind?.stage !== 'mature' || !hasTag(kind, 'tree')) continue;
      nearby++;
      if (distance <= 3 && ++close === 2) return 0;
    }
  }
  return nearby > 0 ? 1 : 2;
}
