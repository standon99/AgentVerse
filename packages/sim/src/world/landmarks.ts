import type { Point, Rect } from '../core/geometry.js';
import { ALL_DIRECTIONS, ORTHOGONAL } from '../core/geometry.js';
import type { WaterField } from '../water/water-system.js';
import { hasTag, type KindRegistries } from './kinds.js';
import type { TileGrid } from './tile-grid.js';

/** A named place an LLM can refer to compactly, such as `forest_1` or `pond_2`. */
export interface Landmark {
  readonly id: string;
  /** Detector kind: forest, pond, lake, stream, clearing, rocks, spring. */
  readonly kind: string;
  /** Tile indices, ascending. */
  readonly tiles: readonly number[];
  readonly bounds: Rect;
  readonly center: Point;
}

/** What detectors may look at. */
export interface LandmarkSource {
  readonly grid: TileGrid;
  readonly kinds: KindRegistries;
  readonly water: WaterField | null;
}

/** One kind of landmark. Returns groups of tile indices; the index names and orders them. */
export interface LandmarkDetector {
  readonly kind: string;
  detect(source: LandmarkSource): number[][];
}

/**
 * Groups tiles that pass `test` into clusters: two tiles are in one cluster when they are within
 * `reach` king moves of each other (reach 1 = touching, 2 = one-tile gaps allowed).
 */
export function cluster(grid: TileGrid, test: (i: number) => boolean, reach: number): number[][] {
  const seen = new Uint8Array(grid.size);
  const groups: number[][] = [];
  for (let start = 0; start < grid.size; start++) {
    if (seen[start] === 1 || !test(start)) continue;
    seen[start] = 1;
    const group: number[] = [];
    const stack = [start];
    while (stack.length > 0) {
      const c = stack.pop() as number;
      group.push(c);
      const { x, y } = grid.pointOf(c);
      for (let dy = -reach; dy <= reach; dy++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (!grid.inBounds(nx, ny)) continue;
          const ni = grid.index(nx, ny);
          if (seen[ni] === 1 || !test(ni)) continue;
          seen[ni] = 1;
          stack.push(ni);
        }
      }
    }
    groups.push(group.sort((a, b) => a - b));
  }
  return groups;
}

/** Adds every tile within one king move of the group, so a forest's area includes its edges. */
function dilate(grid: TileGrid, tiles: readonly number[], keep: (i: number) => boolean): number[] {
  const out = new Set(tiles);
  for (const t of tiles) {
    const { x, y } = grid.pointOf(t);
    for (const o of ALL_DIRECTIONS) {
      if (!grid.inBounds(x + o.dx, y + o.dy)) continue;
      const ni = grid.index(x + o.dx, y + o.dy);
      if (keep(ni)) out.add(ni);
    }
  }
  return [...out].sort((a, b) => a - b);
}

function featureTagged(source: LandmarkSource, i: number, tag: string): boolean {
  const f = source.grid.featureAtIndex(i);
  if (f === undefined) return false;
  const kind = source.kinds.features.get(f.kind);
  return kind !== undefined && hasTag(kind, tag);
}

/** Clusters of trees (any growth stage). */
export class ForestDetector implements LandmarkDetector {
  readonly kind = 'forest';
  private readonly minTrees: number;

  constructor(minTrees = 10) {
    this.minTrees = minTrees;
  }

  detect(source: LandmarkSource): number[][] {
    const dry = (i: number): boolean => source.grid.waterAtIndex(i) === 0;
    // Touching trees only (diagonals count): with one-tile gaps allowed, scattered lone trees
    // chain whole regions into one meaningless "forest".
    return cluster(source.grid, (i) => featureTagged(source, i, 'tree'), 1)
      .filter((g) => g.length >= this.minTrees)
      .map((g) => dilate(source.grid, g, dry));
  }
}

/** Clusters of rocks. */
export class RockDetector implements LandmarkDetector {
  readonly kind = 'rocks';
  detect(source: LandmarkSource): number[][] {
    return cluster(source.grid, (i) => featureTagged(source, i, 'rock'), 2).filter((g) => g.length >= 3);
  }
}

/** Springs, with the tiles around them so villagers standing beside one are "at" it. */
export class SpringDetector implements LandmarkDetector {
  readonly kind = 'spring';
  detect(source: LandmarkSource): number[][] {
    return cluster(source.grid, (i) => featureTagged(source, i, 'spring'), 1).map((g) => dilate(source.grid, g, () => true));
  }
}

/** Standing water: small bodies are ponds, large ones lakes. */
export class StandingWaterDetector implements LandmarkDetector {
  readonly kind: string;
  private readonly minSize: number;
  private readonly maxSize: number;

  constructor(kind: string, minSize: number, maxSize: number) {
    this.kind = kind;
    this.minSize = minSize;
    this.maxSize = maxSize;
  }

  detect(source: LandmarkSource): number[][] {
    const standing = source.water?.standing;
    if (standing === undefined) return [];
    return orthogonalGroups(source.grid, (i) => standing[i] === 1 && source.grid.waterAtIndex(i) > 0).filter(
      (g) => g.length >= this.minSize && g.length <= this.maxSize,
    );
  }
}

/** Running water: stretches of stream between springs, pools and the map edge. */
export class StreamDetector implements LandmarkDetector {
  readonly kind = 'stream';
  detect(source: LandmarkSource): number[][] {
    const standing = source.water?.standing;
    return orthogonalGroups(source.grid, (i) => source.grid.waterAtIndex(i) > 0 && standing?.[i] !== 1).filter((g) => g.length >= 3);
  }
}

/** Tilled soil: each patch is a farm, whatever stage its crops are at. */
export class FarmDetector implements LandmarkDetector {
  readonly kind = 'farm';
  detect(source: LandmarkSource): number[][] {
    const { grid, kinds } = source;
    return orthogonalGroups(grid, (i) => {
      const { x, y } = grid.pointOf(i);
      return kinds.ground.get(grid.groundAt(x, y))?.farmland === true;
    }).filter((g) => g.length >= 2);
  }
}

/** Buildings close together: a hamlet or town, with the ground around them. */
export class TownDetector implements LandmarkDetector {
  readonly kind = 'town';
  detect(source: LandmarkSource): number[][] {
    return cluster(source.grid, (i) => featureTagged(source, i, 'building'), 4).map((g) => dilate(source.grid, g, () => true));
  }
}

/** Open, dry, fertile ground well away from trees: good for gathering, planting or building. */
export class ClearingDetector implements LandmarkDetector {
  readonly kind = 'clearing';
  private readonly minSize: number;

  constructor(minSize = 30) {
    this.minSize = minSize;
  }

  detect(source: LandmarkSource): number[][] {
    const { grid, kinds } = source;
    const nearTree = new Uint8Array(grid.size);
    for (let i = 0; i < grid.size; i++) {
      const f = grid.featureAtIndex(i);
      if (f === undefined || kinds.features.get(f.kind)?.blocksMovement !== true) continue;
      const { x, y } = grid.pointOf(i);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (grid.inBounds(x + dx, y + dy)) nearTree[grid.index(x + dx, y + dy)] = 1;
    }
    const open = (i: number): boolean => {
      if (nearTree[i] === 1 || grid.waterAtIndex(i) > 0) return false;
      const { x, y } = grid.pointOf(i);
      return kinds.ground.get(grid.groundAt(x, y))?.fertile === true;
    };
    return orthogonalGroups(grid, open).filter((g) => g.length >= this.minSize);
  }
}

function orthogonalGroups(grid: TileGrid, test: (i: number) => boolean): number[][] {
  const seen = new Uint8Array(grid.size);
  const groups: number[][] = [];
  for (let start = 0; start < grid.size; start++) {
    if (seen[start] === 1 || !test(start)) continue;
    seen[start] = 1;
    const group: number[] = [];
    const stack = [start];
    while (stack.length > 0) {
      const c = stack.pop() as number;
      group.push(c);
      const { x, y } = grid.pointOf(c);
      for (const o of ORTHOGONAL) {
        if (!grid.inBounds(x + o.dx, y + o.dy)) continue;
        const ni = grid.index(x + o.dx, y + o.dy);
        if (seen[ni] === 1 || !test(ni)) continue;
        seen[ni] = 1;
        stack.push(ni);
      }
    }
    groups.push(group.sort((a, b) => a - b));
  }
  return groups;
}

export function defaultLandmarkDetectors(): LandmarkDetector[] {
  return [
    new SpringDetector(),
    new TownDetector(),
    new FarmDetector(),
    new StandingWaterDetector('lake', 40, Infinity),
    new StandingWaterDetector('pond', 2, 39),
    new StreamDetector(),
    new ForestDetector(),
    new RockDetector(),
    new ClearingDetector(),
  ];
}

/**
 * Names the places on the map. Recomputed lazily when the map has changed since the last look.
 * Names are numbered by position (top-left first) per kind, so they stay put while the map
 * changes a little; a forest cut in two does gain a new name.
 */
export class LandmarkIndex {
  private readonly source: () => LandmarkSource;
  private readonly detectors: readonly LandmarkDetector[];
  private readonly labels: Readonly<Record<string, string>>;
  private cachedVersion = -1;
  private list: Landmark[] = [];
  private byId = new Map<string, Landmark>();
  /** First landmark (in detector order) per tile, -1 for none. */
  private owner = new Int32Array(0);

  constructor(source: () => LandmarkSource, detectors: readonly LandmarkDetector[], labels: Readonly<Record<string, string>> = {}) {
    this.source = source;
    this.detectors = detectors;
    this.labels = labels;
  }

  all(): readonly Landmark[] {
    this.refresh();
    return this.list;
  }

  get(id: string): Landmark | undefined {
    this.refresh();
    return this.byId.get(id);
  }

  /** The landmark a tile belongs to, if any. */
  at(x: number, y: number): Landmark | undefined {
    this.refresh();
    const grid = this.source().grid;
    if (!grid.inBounds(x, y)) return undefined;
    const i = this.owner[grid.index(x, y)] as number;
    return i < 0 ? undefined : this.list[i];
  }

  /** The landmark containing the tile, else the nearest one whose centre is within `radius`. */
  near(p: Point, radius: number): { landmark: Landmark; inside: boolean } | undefined {
    const inside = this.at(p.x, p.y);
    if (inside !== undefined) return { landmark: inside, inside: true };
    let best: Landmark | undefined;
    let bestD = Infinity;
    const grid = this.source().grid;
    for (const l of this.list) {
      for (const t of l.tiles) {
        const q = grid.pointOf(t);
        const d = Math.max(Math.abs(q.x - p.x), Math.abs(q.y - p.y));
        if (d < bestD) {
          bestD = d;
          best = l;
        }
      }
    }
    return best !== undefined && bestD <= radius ? { landmark: best, inside: false } : undefined;
  }

  private refresh(): void {
    const source = this.source();
    if (source.grid.version === this.cachedVersion) return;
    this.cachedVersion = source.grid.version;
    const list: Landmark[] = [];
    const owner = new Int32Array(source.grid.size).fill(-1);
    for (const detector of this.detectors) {
      const label = this.labels[detector.kind] ?? detector.kind;
      const groups = detector.detect(source).sort((a, b) => (a[0] as number) - (b[0] as number));
      groups.forEach((tiles, n) => {
        const landmark = makeLandmark(source.grid, `${label}_${n + 1}`, detector.kind, tiles);
        for (const t of tiles) if ((owner[t] as number) < 0) owner[t] = list.length;
        list.push(landmark);
      });
    }
    this.list = list;
    this.byId = new Map(list.map((l) => [l.id, l]));
    this.owner = owner;
  }
}

function makeLandmark(grid: TileGrid, id: string, kind: string, tiles: number[]): Landmark {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let sx = 0;
  let sy = 0;
  for (const t of tiles) {
    const { x, y } = grid.pointOf(t);
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
    sx += x;
    sy += y;
  }
  // The centre is the member tile nearest the average, so it is always inside the landmark.
  const ax = sx / tiles.length;
  const ay = sy / tiles.length;
  let center = grid.pointOf(tiles[0] as number);
  let best = Infinity;
  for (const t of tiles) {
    const p = grid.pointOf(t);
    const d = (p.x - ax) ** 2 + (p.y - ay) ** 2;
    if (d < best) {
      best = d;
      center = p;
    }
  }
  return { id, kind, tiles, bounds: { x0, y0, x1, y1 }, center };
}
