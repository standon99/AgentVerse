import { ORTHOGONAL } from '../core/geometry.js';
import { MinHeap } from '../core/min-heap.js';

/** What the water system needs to know about the map, and nothing else. */
export interface WaterTerrain {
  readonly width: number;
  readonly height: number;
  elevationAt(index: number): number;
  /** A dam: water can neither stand on nor pass through the tile. */
  blocksWaterAt(index: number): boolean;
  isSpringAt(index: number): boolean;
}

/** The water on a map, derived entirely from the terrain. */
export interface WaterField {
  /** Depth per tile: 0 dry, 1 shallow (streams, lake shallows), 2+ deep. */
  readonly depth: Uint8Array;
  /**
   * Per tile, where its water goes next: another tile index, `OFF_MAP`, or `NO_FLOW` for dry
   * tiles. Lets a renderer draw the current; inside a lake it only shows the way to the outlet.
   */
  readonly flowsTo: Int32Array;
  /** Tiles that hold standing water (lakes and ponds), as opposed to running water. */
  readonly standing: Uint8Array;
}

export interface WaterChange {
  readonly x: number;
  readonly y: number;
  readonly from: number;
  readonly to: number;
}

export const NO_FLOW = -1;
export const OFF_MAP = -2;
const MAX_DEPTH = 255;

/**
 * Steady-state water routing by "fill and spill".
 *
 * 1. Priority flood from the map edge (Barnes et al. 2014). Every tile outside the map is a sink.
 *    Tiles are visited lowest first; each newly reached tile records the tile it was reached
 *    from (its `downstream`) and a filled height `max(own elevation, downstream's filled height)`.
 *    The result is a drainage tree in which every tile drains, never uphill, to the edge, and
 *    every pit is filled exactly to its lowest spill point. Dams are skipped, so water must find
 *    a way around them.
 * 2. From each spring, follow the drainage tree to the edge. Tiles on that course where the
 *    filled height equals the ground are a stream (depth 1). Where the filled height is above
 *    the ground the course crosses a filled pit: the whole flat pool at that level becomes a
 *    lake, depth = filled height - ground.
 *
 * Damming a stream therefore turns the tiles behind the dam into a pit, which fills to its lowest
 * rim and continues from there: a new course. The old bed below the dam is on no spring's course
 * any more and dries out. Removing the dam restores the old tree and so the old course, exactly,
 * because the result is a pure function of the terrain.
 *
 * Every step visits each tile at most once, so it always terminates (O(n log n) for n tiles),
 * and water only ever appears on a spring's course or in a pool that course fills.
 */
export class WaterSystem {
  compute(terrain: WaterTerrain): WaterField {
    const { width, height } = terrain;
    const n = width * height;
    const filled = new Float64Array(n);
    const downstream = new Int32Array(n).fill(NO_FLOW);
    const visited = new Uint8Array(n);
    const heap = new MinHeap();

    // Seed the flood with every open edge tile, draining off the map.
    for (let i = 0; i < n; i++) {
      const x = i % width;
      const y = (i - x) / width;
      const onEdge = x === 0 || y === 0 || x === width - 1 || y === height - 1;
      if (!onEdge || terrain.blocksWaterAt(i)) continue;
      filled[i] = terrain.elevationAt(i);
      downstream[i] = OFF_MAP;
      visited[i] = 1;
      heap.push(i, filled[i] as number);
    }

    for (let c = heap.pop(); c !== undefined; c = heap.pop()) {
      const cx = c % width;
      const cy = (c - cx) / width;
      for (const o of ORTHOGONAL) {
        const nx = cx + o.dx;
        const ny = cy + o.dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const ni = ny * width + nx;
        if (visited[ni] === 1 || terrain.blocksWaterAt(ni)) continue;
        visited[ni] = 1;
        filled[ni] = Math.max(terrain.elevationAt(ni), filled[c] as number);
        downstream[ni] = c;
        heap.push(ni, filled[ni] as number);
      }
    }

    const depth = new Uint8Array(n);
    const flowsTo = new Int32Array(n).fill(NO_FLOW);
    const standing = new Uint8Array(n);
    const onCourse = new Uint8Array(n);

    for (let s = 0; s < n; s++) {
      if (!terrain.isSpringAt(s) || terrain.blocksWaterAt(s)) continue;
      if (downstream[s] === NO_FLOW) {
        // Never reached from the edge: walled in by dams.
        if (standing[s] === 0) this.fillEnclosure(terrain, s, depth, standing);
        continue;
      }
      // Follow the drainage tree. It is a tree rooted off the map, so this ends; joining a
      // course another spring already traced ends it sooner.
      for (let c = s; c !== OFF_MAP && c !== NO_FLOW; c = downstream[c] as number) {
        if (onCourse[c] === 1) break;
        onCourse[c] = 1;
        flowsTo[c] = downstream[c] as number;
        const ground = terrain.elevationAt(c);
        const level = filled[c] as number;
        if (level > ground) {
          if (standing[c] === 0) this.fillPool(terrain, c, level, filled, downstream, depth, flowsTo, standing);
        } else {
          depth[c] = Math.max(depth[c] as number, 1);
        }
      }
    }
    return { depth, flowsTo, standing };
  }

  /** Floods the flat pool at `level` that contains `start`: every connected tile filled above its ground. */
  private fillPool(
    terrain: WaterTerrain,
    start: number,
    level: number,
    filled: Float64Array,
    downstream: Int32Array,
    depth: Uint8Array,
    flowsTo: Int32Array,
    standing: Uint8Array,
  ): void {
    const { width, height } = terrain;
    const stack = [start];
    standing[start] = 1;
    while (stack.length > 0) {
      const c = stack.pop() as number;
      depth[c] = Math.min(MAX_DEPTH, Math.max(depth[c] as number, level - terrain.elevationAt(c)));
      if (flowsTo[c] === NO_FLOW) flowsTo[c] = downstream[c] as number;
      const cx = c % width;
      const cy = (c - cx) / width;
      for (const o of ORTHOGONAL) {
        const nx = cx + o.dx;
        const ny = cy + o.dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const ni = ny * width + nx;
        if (standing[ni] === 1 || terrain.blocksWaterAt(ni)) continue;
        if (filled[ni] !== level || level <= terrain.elevationAt(ni)) continue;
        standing[ni] = 1;
        stack.push(ni);
      }
    }
  }

  /**
   * A spring walled in entirely by dams has no way to the edge. Dams are treated as watertight
   * and tall, so the enclosure fills to the brim: one tile deeper than its highest ground.
   */
  private fillEnclosure(terrain: WaterTerrain, start: number, depth: Uint8Array, standing: Uint8Array): void {
    const { width, height } = terrain;
    const region: number[] = [];
    const stack = [start];
    const seen = new Uint8Array(width * height);
    seen[start] = 1;
    let top = -Infinity;
    while (stack.length > 0) {
      const c = stack.pop() as number;
      region.push(c);
      top = Math.max(top, terrain.elevationAt(c));
      const cx = c % width;
      const cy = (c - cx) / width;
      for (const o of ORTHOGONAL) {
        const nx = cx + o.dx;
        const ny = cy + o.dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const ni = ny * width + nx;
        if (seen[ni] === 1 || terrain.blocksWaterAt(ni)) continue;
        seen[ni] = 1;
        stack.push(ni);
      }
    }
    for (const c of region) {
      depth[c] = Math.min(MAX_DEPTH, top + 1 - terrain.elevationAt(c));
      standing[c] = 1;
    }
  }
}

/** Lists the tiles whose depth differs between two fields, in tile order. */
export function diffWater(before: Uint8Array, after: Uint8Array, width: number): WaterChange[] {
  const changes: WaterChange[] = [];
  for (let i = 0; i < after.length; i++) {
    const from = before[i] as number;
    const to = after[i] as number;
    if (from !== to) changes.push({ x: i % width, y: Math.floor(i / width), from, to });
  }
  return changes;
}
