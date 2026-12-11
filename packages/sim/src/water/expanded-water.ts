import type { WorldSnapshot } from '../persistence/snapshot.js';
import { NO_FLOW, OFF_MAP, type WaterField, type WaterSystem, type WaterTerrain } from './water-system.js';

/** Keeps the drainage of the inherited terrain and extends its outlets through the new land. */
export function expandedWater(
  water: WaterSystem,
  terrain: WaterTerrain,
  original: NonNullable<WorldSnapshot['expandedFrom']>,
): WaterField {
  const { width, height } = terrain;
  const size = width * height;
  const translate = (index: number): number => Math.floor(index / original.width) * width + index % original.width;
  const old = water.compute({
    ...original,
    elevationAt: (index) => terrain.elevationAt(translate(index)),
    isSpringAt: (index) => terrain.isSpringAt(translate(index)),
  });
  const depth = new Uint8Array(size);
  const standing = new Uint8Array(size);
  const flowsTo = new Int32Array(size).fill(NO_FLOW);
  function extend(from: number, step: number, length: number): void {
    if (length === 0) return;
    const level = depth[from]!;
    if (flowsTo[from] === OFF_MAP) flowsTo[from] = from + step;
    for (let offset = 1; offset <= length; offset++) {
      const index = from + step * offset;
      depth[index] = level;
      standing[index] = standing[from]!;
      flowsTo[index] = offset === length ? OFF_MAP : index + step;
    }
  }
  for (let index = 0; index < old.depth.length; index++) {
    const at = translate(index);
    depth[at] = old.depth[index]!;
    standing[at] = old.standing[index]!;
    const next = old.flowsTo[index]!;
    flowsTo[at] = next < 0 ? next : translate(next);
    if (depth[at] === 0) continue;
    if (index % original.width === original.width - 1) extend(at, 1, width - original.width);
    if (Math.floor(index / original.width) === original.height - 1) extend(at, width, height - original.height);
  }
  return { depth, standing, flowsTo };
}
