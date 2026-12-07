import { EventBus } from '../core/event-bus.js';
import { ALL_DIRECTIONS, ORTHOGONAL, type Point } from '../core/geometry.js';
import { IdSource } from '../core/id-source.js';
import { MinHeap } from '../core/min-heap.js';
import { SeededRandom } from '../core/random.js';
import type { SimEvent } from '../events.js';
import { MAX_SPAN } from '../building/placement-planner.js';
import { WorldWalkability } from '../villagers/pathfinder.js';

/** Land smaller than this beyond water is left as an island rather than bridged. */
const MIN_BRIDGED_LAND = 20;
import { NO_FLOW, OFF_MAP, WaterSystem, type WaterField } from '../water/water-system.js';
import { clearTreesCoveringTile } from '../world/clear-tree-room.js';
import type { KindRegistries } from '../world/kinds.js';
import { ProtectionPolicy } from '../world/protection.js';
import { SimClock } from '../world/sim-clock.js';
import { TileGrid } from '../world/tile-grid.js';
import { WorldEditor } from '../world/world-editor.js';
import type { WorldTheme } from './theme.js';
import { ValueNoise } from './value-noise.js';

export interface GenerateOptions {
  readonly width: number;
  readonly height: number;
  readonly seed: number | string;
  readonly theme: WorldTheme;
  readonly kinds: KindRegistries;
  readonly villagerCount: number;
}

export interface GeneratedWorld {
  readonly grid: TileGrid;
  readonly ids: IdSource;
  /** Centre of the clearing the villagers start in. */
  readonly start: Point;
  /** One distinct walkable tile per villager, all connected to `start`. */
  readonly spawnPoints: readonly Point[];
  /** Tree count at generation; scripted life aims to keep the woods around this size. */
  readonly treeTarget: number;
  /** Rock count at generation; rocks that grow back never bring the count above this. */
  readonly rockTarget: number;
}

/**
 * Builds a natural landscape from a seed and a theme. Each stage draws from its own forked
 * generator, so changing one stage leaves the others' randomness untouched.
 */
export class WorldGenerator {
  private readonly water = new WaterSystem();

  generate(options: GenerateOptions): GeneratedWorld {
    const { width, height, theme, kinds } = options;
    const root = new SeededRandom(options.seed);
    const grid = new TileGrid(width, height, theme.ground.base);
    const ids = new IdSource();
    const clock = new SimClock();
    const editor = new WorldEditor({ grid, kinds, water: this.water, bus: new EventBus<SimEvent>(), clock, rng: root.fork('schedule'), ids });

    const relief = this.raiseTerrain(grid, theme, root.fork('terrain'));
    this.placeSprings(editor, theme, root.fork('springs'));
    this.scoopPonds(editor, theme, root.fork('ponds'));
    this.shapeValley(editor, theme.springKind);
    this.paintGround(grid, theme, relief, root.fork('ground'));
    this.growForest(editor, theme, root.fork('forest'));
    this.scatter(editor, theme, relief, root.fork('scatter'));
    const start = this.clearOpenings(editor, theme, root.fork('clearings'));
    this.bridgeLand(editor, start);
    this.connect(editor, kinds, start);
    const protection = new ProtectionPolicy(grid);
    for (let index = 0; index < grid.size; index++) {
      const { x, y } = grid.pointOf(index);
      const feature = grid.featureAtIndex(index);
      if (grid.groundAt(x, y) === 'road' || (feature !== undefined && kinds.features.require(feature.kind).tags.includes('built'))) {
        clearTreesCoveringTile(editor, protection, x, y);
      }
    }
    const spawnPoints = this.spawnPoints(grid, kinds, start, options.villagerCount);
    const treeTarget = grid.allFeatures().filter((f) => kinds.features.get(f.kind)?.tags.includes('tree') === true).length;
    const rockTarget = grid.allFeatures().filter((f) => kinds.features.get(f.kind)?.tags.includes('rock') === true).length;
    return { grid, ids, start, spawnPoints, treeTarget, rockTarget };
  }

  /** Elevation from fractal noise plus a tilt. Returns each tile's relative height in [0, 1]. */
  private raiseTerrain(grid: TileGrid, theme: WorldTheme, rng: SeededRandom): Float64Array {
    const noise = new ValueNoise(rng.int(0, 2 ** 31));
    const angle = rng.next() * Math.PI * 2;
    const ax = Math.cos(angle);
    const ay = Math.sin(angle);
    const raw = new Float64Array(grid.size);
    const span = Math.abs(ax) * grid.width + Math.abs(ay) * grid.height;
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        const hills = noise.fractal(x / theme.terrain.hillScale, y / theme.terrain.hillScale, 4);
        // Projection on the tilt direction, 0 at the low side and 1 at the high side.
        const slope = ((x - grid.width / 2) * ax + (y - grid.height / 2) * ay) / span + 0.5;
        raw[grid.index(x, y)] = hills * (1 - theme.terrain.tilt) + slope * theme.terrain.tilt;
      }
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of raw) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    const levels = theme.terrain.elevationLevels;
    for (let i = 0; i < grid.size; i++) {
      const rel = ((raw[i] as number) - lo) / Math.max(1e-9, hi - lo);
      raw[i] = rel;
      const { x, y } = grid.pointOf(i);
      grid.setElevation(x, y, Math.min(levels - 1, Math.floor(rel * levels)));
    }
    return raw;
  }

  /** Puts each spring on high ground where its stream will run the longest. */
  private placeSprings(editor: WorldEditor, theme: WorldTheme, rng: SeededRandom): void {
    const grid = editor.grid;
    const margin = 3;
    const candidates: number[] = [];
    const sorted = [...grid.elevationArray()].sort((a, b) => a - b);
    const highLine = sorted[Math.floor(sorted.length * 0.7)] as number;
    for (let i = 0; i < grid.size; i++) {
      const { x, y } = grid.pointOf(i);
      if (x < margin || y < margin || x >= grid.width - margin || y >= grid.height - margin) continue;
      if (grid.elevationArray()[i] as number >= highLine && grid.waterAtIndex(i) === 0) candidates.push(i);
    }
    for (let s = 0; s < theme.water.springs; s++) {
      let best = -1;
      let bestWet = -1;
      for (const i of rng.shuffled(candidates).slice(0, 16)) {
        if (grid.waterAtIndex(i) > 0 || grid.featureAtIndex(i) !== undefined) continue;
        const preview = editor.previewWater(new Map([[i, theme.springKind]]));
        let wet = 0;
        for (const d of preview.depth) if (d > 0) wet++;
        if (wet > bestWet) {
          bestWet = wet;
          best = i;
        }
      }
      if (best < 0) return;
      const p = grid.pointOf(best);
      editor.placeFeature(p.x, p.y, theme.springKind, 'world');
    }
  }

  /** Scoops a bowl somewhere along each stream so it pools into a pond on its way. */
  private scoopPonds(editor: WorldEditor, theme: WorldTheme, rng: SeededRandom): void {
    const grid = editor.grid;
    for (const spring of grid.allFeatures().filter((f) => f.kind === theme.springKind)) {
      if (!rng.chance(theme.water.pondChance)) continue;
      const course = this.course(grid.index(spring.x, spring.y), editor.waterField);
      for (let attempt = 0; attempt < 6; attempt++) {
        const at = course[Math.floor(course.length * (0.35 + rng.next() * 0.35))];
        if (at === undefined) break;
        const c = grid.pointOf(at);
        const r = rng.int(2, 4);
        if (c.x <= r + 1 || c.y <= r + 1 || c.x >= grid.width - r - 2 || c.y >= grid.height - r - 2) continue;
        const saved = new Map<number, number>();
        const base = grid.elevationAt(c.x, c.y);
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            const d = Math.sqrt(dx * dx + dy * dy);
            if (d > r + 0.3) continue;
            const x = c.x + dx;
            const y = c.y + dy;
            if (grid.featureAt(x, y) !== undefined) continue;
            saved.set(grid.index(x, y), grid.elevationAt(x, y));
            grid.setElevation(x, y, Math.min(grid.elevationAt(x, y), base - 3 + Math.floor(d)));
          }
        }
        editor.recomputeWater();
        const field = editor.waterField;
        let pooled = 0;
        if (field !== null) for (const i of saved.keys()) if (field.standing[i] === 1) pooled++;
        if (pooled >= 4) break;
        for (const [i, e] of saved) {
          const p = grid.pointOf(i);
          grid.setElevation(p.x, p.y, e);
        }
        editor.recomputeWater();
      }
    }
  }

  /** Shape a wide upstream shelf and a narrow throat along the longest spring course. */
  private shapeValley(editor: WorldEditor, springKind: string): void {
    const { grid, waterField } = editor;
    if (waterField === null) return;
    const course = grid.allFeatures().filter((feature) => feature.kind === springKind)
      .map((spring) => this.course(grid.index(spring.x, spring.y), waterField))
      .sort((a, b) => b.length - a.length)[0];
    if (course === undefined) return;
    const length = 9;
    for (let end = length; end < course.length - 2; end++) {
      const reach = course.slice(end - length + 1, end + 1);
      const first = grid.pointOf(reach[0] as number);
      const last = grid.pointOf(reach[length - 1] as number);
      const dx = Math.sign(last.x - first.x);
      const dy = Math.sign(last.y - first.y);
      if (Math.abs(last.x - first.x) + Math.abs(last.y - first.y) !== length - 1 || dx * dy !== 0) continue;
      if (reach.some((index) => waterField.standing[index] === 1)) continue;
      const bed = grid.elevationAt(last.x, last.y);
      const raised = new Map<number, number>();
      for (let along = 0; along < length; along++) {
        const width = along < 5 ? 3 : along < 7 ? 2 : 1;
        for (let across = -width - 1; across <= width + 1; across++) {
          const x = first.x + along * dx - across * dy;
          const y = first.y + along * dy + across * dx;
          if (x <= 0 || y <= 0 || x >= grid.width - 1 || y >= grid.height - 1) continue;
          const index = grid.index(x, y);
          if (across !== 0 && grid.waterAtIndex(index) > 0) continue;
          const elevation = Math.abs(across) > width ? Math.max(grid.elevationAt(x, y), bed + 6) : bed + Number(across !== 0);
          raised.set(index, elevation);
        }
      }
      // Close the upstream rim where the spring approaches on low ground.
      for (const index of course.slice(0, end - length + 1)) {
        const { x, y } = grid.pointOf(index);
        for (const { dx, dy } of ORTHOGONAL) {
          const nx = x + dx;
          const ny = y + dy;
          if (!grid.inBounds(nx, ny)) continue;
          const neighbor = grid.index(nx, ny);
          if (grid.waterAtIndex(neighbor) === 0 && !raised.has(neighbor)) {
            raised.set(neighbor, Math.max(grid.elevationAt(nx, ny), bed + 5));
          }
        }
      }
      const preview = editor.previewWater(new Map(), raised);
      // Keep the original trace, shoreline and ponds, including any other springs.
      if (!sameWaterCourse(waterField, preview)) continue;
      const trial = new Map(raised);
      const throat = reach[length - 1] as number;
      for (let across = -2; across <= 2; across++) {
        const index = grid.index(last.x - across * dy, last.y + across * dx);
        trial.set(index, Math.max(raised.get(index) ?? bed, bed + (across === 0 ? 4 : 5)));
      }
      const dammed = editor.previewWater(new Map(), trial);
      if (dammed.depth[throat] !== 1 || dammed.standing.reduce((count, flag, index) => count + Number(flag === 1 && waterField.standing[index] !== 1), 0) < 12) continue;
      if (!course.slice(end).every((index) => dammed.flowsTo[index] === waterField.flowsTo[index])) continue;
      this.applyValley(editor, raised);
      return;
    }
    this.shapeWindingValley(editor, course, waterField);
  }

  /** On bends, follow each cross-section and widen the upstream end between the banks. */
  private shapeWindingValley(editor: WorldEditor, course: readonly number[], water: WaterField): void {
    const { grid } = editor;
    for (let start = 0; start + 8 < course.length; start++) {
      const banks = new Map<number, number>();
      let sections = 0;
      for (let offset = 0; offset < 8; offset++) {
        const index = course[start + offset] as number;
        const point = grid.pointOf(index);
        const next = grid.pointOf(course[start + offset + 1] as number);
        const dx = next.y - point.y;
        const dy = point.x - next.x;
        const crest = grid.elevationAt(point.x, point.y) + 5;
        let sides = 0;
        for (const side of [-1, 1]) {
          let found = false;
          for (let distance = offset < 4 ? 3 : 2; distance <= 6; distance++) {
            const x = point.x + distance * dx * side;
            const y = point.y + distance * dy * side;
            if (!grid.inBounds(x, y)) break;
            const bank = grid.index(x, y);
            if (water.depth[bank] !== 0) continue;
            banks.set(bank, Math.max(banks.get(bank) ?? grid.elevationAt(x, y), crest));
            found = true;
          }
          if (found) sides++;
        }
        if (sides < 2) break;
        sections++;
      }
      if (sections < 8) continue;
      const preview = editor.previewWater(new Map(), banks);
      if (!sameWaterCourse(water, preview)) continue;
      this.applyValley(editor, banks);
      return;
    }
  }

  private applyValley(editor: WorldEditor, elevations: ReadonlyMap<number, number>): void {
    for (const [index, elevation] of elevations) {
      const { x, y } = editor.grid.pointOf(index);
      editor.grid.setElevation(x, y, elevation);
    }
    editor.recomputeWater();
  }

  private course(from: number, field: WaterField | null): number[] {
    const out: number[] = [];
    if (field === null) return out;
    for (let c = from; c !== OFF_MAP && c !== NO_FLOW && out.length < field.depth.length; c = field.flowsTo[c] as number) out.push(c);
    return out;
  }

  private paintGround(grid: TileGrid, theme: WorldTheme, relief: Float64Array, rng: SeededRandom): void {
    const patches = new ValueNoise(rng.int(0, 2 ** 31));
    for (let i = 0; i < grid.size; i++) {
      const { x, y } = grid.pointOf(i);
      let ground = theme.ground.base;
      if ((relief[i] as number) >= theme.ground.highAbove) ground = theme.ground.high;
      else if (patches.fractal(x / 7, y / 7, 2) < theme.ground.patchCover) ground = theme.ground.patch;
      const wetNearby = grid.waterAtIndex(i) > 0 || ALL_DIRECTIONS.some((o) => grid.inBounds(x + o.dx, y + o.dy) && grid.waterAt(x + o.dx, y + o.dy) > 0);
      if (wetNearby && (grid.waterAtIndex(i) > 0 || rng.chance(0.75))) ground = theme.ground.shore;
      grid.setGround(x, y, ground);
    }
  }

  private growForest(editor: WorldEditor, theme: WorldTheme, rng: SeededRandom): void {
    const grid = editor.grid;
    const noise = new ValueNoise(rng.int(0, 2 ** 31));
    const values = new Float64Array(grid.size);
    const land: number[] = [];
    for (let i = 0; i < grid.size; i++) {
      const { x, y } = grid.pointOf(i);
      values[i] = noise.fractal(x / 9, y / 9, 3);
      if (grid.waterAtIndex(i) === 0) land.push(values[i] as number);
    }
    land.sort((a, b) => b - a);
    const threshold = land[Math.floor(land.length * theme.forest.cover)] ?? Infinity;
    for (let i = 0; i < grid.size; i++) {
      const { x, y } = grid.pointOf(i);
      if (!this.isOpenFertile(editor, x, y)) continue;
      const p = (values[i] as number) >= threshold ? theme.forest.density : theme.forest.loneTrees;
      if (!rng.chance(p)) continue;
      const stage = rng.weighted(theme.forest.stages, (s) => s.share);
      if (stage !== undefined) editor.placeFeature(x, y, stage.kind, 'world');
    }
  }

  private scatter(editor: WorldEditor, theme: WorldTheme, relief: Float64Array, rng: SeededRandom): void {
    const grid = editor.grid;
    for (let i = 0; i < grid.size; i++) {
      const { x, y } = grid.pointOf(i);
      if (grid.waterAtIndex(i) > 0 || grid.featureAtIndex(i) !== undefined) continue;
      const rockChance = (relief[i] as number) >= theme.ground.highAbove ? theme.rocks.onHigh : theme.rocks.elsewhere;
      if (rng.chance(rockChance)) {
        editor.placeFeature(x, y, theme.rocks.kind, 'world');
        continue;
      }
      if (!this.isOpenFertile(editor, x, y)) continue;
      for (const s of theme.scatter) {
        if (rng.chance(s.chance)) {
          editor.placeFeature(x, y, s.kind, 'world');
          break;
        }
      }
    }
  }

  /** Opens clearings; the first, nearest the middle and away from water, is where villagers start. */
  private clearOpenings(editor: WorldEditor, theme: WorldTheme, rng: SeededRandom): Point {
    const grid = editor.grid;
    const r = theme.clearings.radius;
    const dryAround = (c: Point): boolean => {
      for (let dy = -r - 1; dy <= r + 1; dy++) for (let dx = -r - 1; dx <= r + 1; dx++) if (grid.inBounds(c.x + dx, c.y + dy) && grid.waterAt(c.x + dx, c.y + dy) > 0) return false;
      return true;
    };
    const candidates: Point[] = [];
    for (let i = 0; i < 400; i++) {
      const c = { x: rng.int(r + 1, grid.width - r - 1), y: rng.int(r + 1, grid.height - r - 1) };
      if (dryAround(c)) candidates.push(c);
    }
    const mid = { x: grid.width / 2, y: grid.height / 2 };
    candidates.sort((a, b) => Math.hypot(a.x - mid.x, a.y - mid.y) - Math.hypot(b.x - mid.x, b.y - mid.y));
    const start = candidates[0] ?? { x: Math.floor(mid.x), y: Math.floor(mid.y) };
    const centres = [start, ...rng.shuffled(candidates.slice(1)).slice(0, Math.max(0, theme.clearings.count - 1))];
    for (const c of centres) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dy * dy > r * r + 1 || !grid.inBounds(c.x + dx, c.y + dy)) continue;
          const f = grid.featureAt(c.x + dx, c.y + dy);
          if (f !== undefined && !this.isWaterFeature(editor, f.kind)) editor.changeFeature(f, null, 'world');
        }
      }
    }
    return start;
  }

  /**
   * Makes every piece of land that touches the start area by ground actually reachable on foot,
   * by cutting the cheapest corridors through blocking features. Deep water is never crossed, so
   * land beyond a lake may stay out of reach; streams are shallow and can be waded.
   */
  private connect(editor: WorldEditor, kinds: KindRegistries, start: Point): void {
    const grid = editor.grid;
    const walk = new WorldWalkability(grid, kinds);
    const reachable = this.reachableFrom(grid, walk, start);
    // Dijkstra from the reachable set over all non-deep tiles; blocking features cost extra.
    const dist = new Float64Array(grid.size).fill(Infinity);
    const parent = new Int32Array(grid.size).fill(-1);
    const heap = new MinHeap();
    for (let i = 0; i < grid.size; i++) {
      if (reachable[i] === 1) {
        dist[i] = 0;
        heap.push(i, 0);
      }
    }
    for (let c = heap.pop(); c !== undefined; c = heap.pop()) {
      const { x, y } = grid.pointOf(c);
      for (const o of ORTHOGONAL) {
        const nx = x + o.dx;
        const ny = y + o.dy;
        if (!grid.inBounds(nx, ny) || (grid.waterAt(nx, ny) > 0 && !this.crossesAt(editor, nx, ny))) continue;
        const f = grid.featureAt(nx, ny);
        if (f !== undefined && this.isWaterFeature(editor, f.kind)) continue;
        const ni = grid.index(nx, ny);
        const step = walk.isWalkable(nx, ny) ? 1 : 6;
        const d = (dist[c] as number) + step;
        if (d < (dist[ni] as number)) {
          dist[ni] = d;
          parent[ni] = c;
          heap.push(ni, d);
        }
      }
    }
    for (let i = 0; i < grid.size; i++) {
      const p = grid.pointOf(i);
      if (reachable[i] === 1 || !walk.isWalkable(p.x, p.y) || !Number.isFinite(dist[i] as number)) continue;
      for (let c = i; c >= 0 && reachable[c] !== 1; c = parent[c] as number) {
        reachable[c] = 1;
        const q = grid.pointOf(c);
        const f = grid.featureAt(q.x, q.y);
        if (f !== undefined && !walk.isWalkable(q.x, q.y)) editor.changeFeature(f, null, 'world');
      }
    }
  }

  /**
   * Water blocks walking, so land split by a stream or lake would strand villagers. Repeatedly
   * finds the shortest straight water crossing (up to `MAX_SPAN` tiles) from the start's land to
   * another sizeable piece of land, and bridges it, until no such piece is in reach.
   */
  private bridgeLand(editor: WorldEditor, start: Point): void {
    const grid = editor.grid;
    const bridgeKind = editor.kinds.features.all().find((k) => k.crossesWater === true)?.id;
    if (bridgeKind === undefined) return;
    for (let round = 0; round < 16; round++) {
      const { label, sizes } = this.landComponents(editor);
      const main = label[grid.index(start.x, start.y)] as number;
      let best: { tiles: number[]; score: number } | null = null;
      for (let i = 0; i < grid.size; i++) {
        if (label[i] !== main) continue;
        const p = grid.pointOf(i);
        for (const o of ORTHOGONAL) {
          const tiles: number[] = [];
          let x = p.x + o.dx;
          let y = p.y + o.dy;
          while (grid.inBounds(x, y) && grid.waterAt(x, y) > 0 && grid.featureAt(x, y) === undefined && tiles.length <= MAX_SPAN) {
            tiles.push(grid.index(x, y));
            x += o.dx;
            y += o.dy;
          }
          if (tiles.length === 0 || tiles.length > MAX_SPAN || !grid.inBounds(x, y)) continue;
          const other = label[grid.index(x, y)] as number;
          if (other < 0 || other === main || (sizes[other] ?? 0) < MIN_BRIDGED_LAND) continue;
          // Short spans first, then near the start: bridges where a village would build them.
          const score = tiles.length * 1000 + Math.abs(p.x - start.x) + Math.abs(p.y - start.y);
          if (best === null || score < best.score) best = { tiles, score };
        }
      }
      if (best === null) return;
      for (const t of best.tiles) {
        const q = grid.pointOf(t);
        editor.placeFeature(q.x, q.y, bridgeKind, 'world');
      }
    }
  }

  /** Land (dry or bridged tiles) split into orthogonally connected pieces; -1 for water. */
  private landComponents(editor: WorldEditor): { label: Int32Array; sizes: number[] } {
    const grid = editor.grid;
    const label = new Int32Array(grid.size).fill(-1);
    const sizes: number[] = [];
    const land = (x: number, y: number): boolean => grid.waterAt(x, y) === 0 || this.crossesAt(editor, x, y);
    for (let s = 0; s < grid.size; s++) {
      const sp = grid.pointOf(s);
      if (label[s] !== -1 || !land(sp.x, sp.y)) continue;
      const id = sizes.length;
      let n = 0;
      const stack = [s];
      label[s] = id;
      while (stack.length > 0) {
        const c = stack.pop() as number;
        n++;
        const { x, y } = grid.pointOf(c);
        for (const o of ORTHOGONAL) {
          const nx = x + o.dx;
          const ny = y + o.dy;
          if (!grid.inBounds(nx, ny) || !land(nx, ny)) continue;
          const ni = grid.index(nx, ny);
          if (label[ni] !== -1) continue;
          label[ni] = id;
          stack.push(ni);
        }
      }
      sizes.push(n);
    }
    return { label, sizes };
  }

  private crossesAt(editor: WorldEditor, x: number, y: number): boolean {
    const f = editor.grid.featureAt(x, y);
    return f !== undefined && editor.kinds.features.get(f.kind)?.crossesWater === true;
  }

  private reachableFrom(grid: TileGrid, walk: WorldWalkability, start: Point): Uint8Array {
    const seen = new Uint8Array(grid.size);
    const s = grid.index(start.x, start.y);
    seen[s] = 1;
    const queue = [s];
    for (let q = 0; q < queue.length; q++) {
      const { x, y } = grid.pointOf(queue[q] as number);
      for (const o of ORTHOGONAL) {
        if (!walk.isWalkable(x + o.dx, y + o.dy)) continue;
        const ni = grid.index(x + o.dx, y + o.dy);
        if (seen[ni] === 1) continue;
        seen[ni] = 1;
        queue.push(ni);
      }
    }
    return seen;
  }

  private spawnPoints(grid: TileGrid, kinds: KindRegistries, start: Point, count: number): Point[] {
    const walk = new WorldWalkability(grid, kinds);
    const reachable = this.reachableFrom(grid, walk, start);
    const tiles: Point[] = [];
    for (let i = 0; i < grid.size; i++) if (reachable[i] === 1 && grid.waterAtIndex(i) === 0) tiles.push(grid.pointOf(i));
    tiles.sort((a, b) => Math.hypot(a.x - start.x, a.y - start.y) - Math.hypot(b.x - start.x, b.y - start.y) || a.y - b.y || a.x - b.x);
    return tiles.slice(0, count);
  }

  private isOpenFertile(editor: WorldEditor, x: number, y: number): boolean {
    const grid = editor.grid;
    if (grid.waterAt(x, y) > 0 || grid.featureAt(x, y) !== undefined) return false;
    return ALL_DIRECTIONS.every((o) => !grid.inBounds(x + o.dx, y + o.dy) || !this.isWaterFeatureAt(editor, x + o.dx, y + o.dy));
  }

  private isWaterFeatureAt(editor: WorldEditor, x: number, y: number): boolean {
    const f = editor.grid.featureAt(x, y);
    return f !== undefined && this.isWaterFeature(editor, f.kind);
  }

  /** Springs and dams shape the water, so generation never clears them away or crowds them. */
  private isWaterFeature(editor: WorldEditor, kindId: string): boolean {
    const kind = editor.kinds.features.get(kindId);
    return kind !== undefined && (kind.emitsWater || kind.blocksWater);
  }
}

function sameWaterCourse(before: WaterField, after: WaterField): boolean {
  return before.depth.every((depth, index) => depth === after.depth[index] && before.flowsTo[index] === after.flowsTo[index]);
}
