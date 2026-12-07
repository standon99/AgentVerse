import { formatPoint, ORTHOGONAL, type Point } from '../core/geometry.js';
import type { PlacementRejection } from '../events.js';
import { OFF_MAP, type WaterField } from '../water/water-system.js';
import { copyFeature, type DamAxis, type Feature, type TileGrid } from '../world/tile-grid.js';

/** One tile the planner will build. Matches `PlannedPiece` without importing it (that file calls back here). */
export interface DamTilePlan {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly placeable: string;
  readonly dam: { readonly crest: number; readonly spillway: boolean; readonly axis: DamAxis };
}

/** How far past the water each end may search for ground as high as the crest. */
export const DAM_TIE_LIMIT = 12;
const GREAT_DAM_TIE_LIMIT = 20;
/** Maximum height of a stone dam above its bed. */
export const STONE_DAM_HEIGHT = 2;
/** Maximum height of a great dam above its bed. */
export const GREAT_DAM_HEIGHT = 5;

export const DAM_TOO_FLAT = 'the land here is too flat to hold a lake behind a dam: try where the banks are higher';
export const DAM_NO_WATER = 'the line crosses no running water';
export const DAM_NOT_STRAIGHT = 'a dam runs straight, along a row or a column';
export const DAM_BUILT = 'the line would pass through something built';

/** The elevation the water sees on a dam tile: the crest, or one under it on the spillway, and never below the ground. */
export function damWaterElevation(ground: number, crest: number, spillway: boolean): number {
  return Math.max(ground, spillway ? crest - 1 : crest);
}

/**
 * A saved world from before dams had a crest: each dam tile becomes a stone dam, and tiles that
 * stand side by side become one dam (see `joinLoneDams`).
 */
export function repairLegacyDams(grid: TileGrid): void {
  for (const feature of grid.allFeatures()) {
    if (feature.kind !== 'dam' || feature.dam !== undefined || feature.site !== undefined) continue;
    feature.dam = { group: feature.id, crest: grid.elevationAt(feature.x, feature.y) + STONE_DAM_HEIGHT, spillway: true, axis: 'row', holding: true };
  }
  joinLoneDams(grid);
}

/**
 * One-tile dams that stand in a straight line, touching, are one dam: a single wall with a single
 * spillway, not a comb of weirs each letting the water through. This is what a row of the old
 * one-tile dams was meant to be, and what a dam put down tile by tile by hand becomes. Rows are
 * joined first, then columns among what is left. Dams the planner laid (more than one tile) are
 * never touched. Returns each tile it changed, with a copy of how it was, so the change can be announced.
 */
export function joinLoneDams(grid: TileGrid): { before: Feature; feature: Feature }[] {
  const changed: { before: Feature; feature: Feature }[] = [];
  const tilesInGroup = new Map<string, number>();
  for (const feature of grid.allFeatures()) {
    if (feature.kind === 'dam' && feature.dam !== undefined) tilesInGroup.set(feature.dam.group, (tilesInGroup.get(feature.dam.group) ?? 0) + 1);
  }
  const isLone = (x: number, y: number): Feature | undefined => {
    if (!grid.inBounds(x, y)) return undefined;
    const feature = grid.featureAt(x, y);
    if (feature === undefined || feature.kind !== 'dam' || feature.dam === undefined || feature.site !== undefined) return undefined;
    return tilesInGroup.get(feature.dam.group) === 1 ? feature : undefined;
  };
  for (const axis of ['row', 'column'] as const) {
    const step = axis === 'row' ? { x: 1, y: 0 } : { x: 0, y: 1 };
    for (let y = 0; y < grid.height; y++) {
      for (let x = 0; x < grid.width; x++) {
        // Start only at the first tile of a run, so each run is seen once.
        if (isLone(x, y) === undefined || isLone(x - step.x, y - step.y) !== undefined) continue;
        const run: Feature[] = [];
        for (let k = 0; ; k++) {
          const next = isLone(x + step.x * k, y + step.y * k);
          if (next === undefined) break;
          run.push(next);
        }
        if (run.length < 2) continue;
        const grounds = run.map((feature) => grid.elevationAt(feature.x, feature.y));
        const bed = Math.min(...grounds);
        // The spillway goes over the lowest ground; among equals, the one nearest the middle.
        const middle = (run.length - 1) / 2;
        let spillway = 0;
        grounds.forEach((ground, k) => {
          if (ground === bed && (grounds[spillway] !== bed || Math.abs(k - middle) < Math.abs(spillway - middle))) spillway = k;
        });
        const group = (run[0] as Feature).id;
        run.forEach((feature, k) => {
          const before = copyFeature(feature);
          feature.dam = { group, crest: bed + STONE_DAM_HEIGHT, spillway: k === spillway, axis, holding: true };
          changed.push({ before, feature });
        });
        tilesInGroup.set(group, run.length);
      }
    }
  }
  return changed;
}

export function damHeight(placeableId: string): number {
  return placeableId === 'great_dam' ? GREAT_DAM_HEIGHT : STONE_DAM_HEIGHT;
}

export function damTitle(placeableId: string): string {
  return placeableId === 'great_dam' ? 'Great dam' : 'Stone dam';
}

/** Why a tile may not be part of the dam line, or drowned by the lake it makes. */
export interface DamObjection {
  readonly code: PlacementRejection;
  readonly reason: string;
}

export interface DamDraft {
  readonly ok: true;
  readonly pieces: readonly DamTilePlan[];
  readonly summary: string;
  readonly advice: readonly string[];
  /** Newly standing tiles the lake adds, for tests that check the preview against the world. */
  readonly lakeTiles: number;
  readonly trees: number;
  readonly spillway: Point;
  readonly axis: DamAxis;
  readonly crest: number;
}

export type DamOutcome = DamDraft | { readonly ok: false; readonly code: PlacementRejection; readonly reason: string };

/**
 * Plans a straight dam. `line` is the row or column the user dragged (one tile is a click, and
 * then the dam is laid across the flow). Each end is extended until the ground is at least the
 * crest, so the water cannot step round it. The spillway is the tile over the lowest ground on
 * the stream's own course.
 */
export function planDam(
  grid: TileGrid,
  field: WaterField,
  placeableId: string,
  where: { readonly line?: readonly Point[]; readonly at?: Point },
  blocked: (x: number, y: number) => DamObjection | null,
  drown: (x: number, y: number) => DamObjection | null,
  isTree: (x: number, y: number) => boolean,
  preview: (raised: ReadonlyMap<number, number>) => WaterField,
): DamOutcome {
  const height = damHeight(placeableId);
  const located = locate(grid, field, where);
  if (!located.ok) return located;
  const reach = placeableId === 'great_dam' ? GREAT_DAM_TIE_LIMIT : DAM_TIE_LIMIT;
  let extended = extendToCrest(grid, field, located.tiles, located.axis, height, reach);
  for (let candidate = height - 1; !extended.ok && candidate >= 1; candidate--) {
    extended = extendToCrest(grid, field, located.tiles, located.axis, candidate, reach);
  }
  if (!extended.ok) return extended;
  const { tiles, crest } = extended;
  for (const tile of tiles) {
    const why = blocked(tile.x, tile.y);
    if (why !== null) return fail(why.code, why.reason);
  }
  const course = tiles.filter((p) => running(grid, field, p.x, p.y));
  if (course.length === 0) return fail('no_room', where.line !== undefined && where.line.length > 1 ? DAM_NO_WATER : noWaterAt(located.tiles[0] ?? { x: 0, y: 0 }));
  const spillway = lowest(grid, course);
  const raised = new Map<number, number>();
  for (const tile of tiles) {
    const ground = grid.elevationAt(tile.x, tile.y);
    const opening = tile.x === spillway.x && tile.y === spillway.y;
    raised.set(grid.index(tile.x, tile.y), damWaterElevation(ground, crest, opening));
  }
  const after = preview(raised);
  const report = describeLake(grid, field, after, tiles, spillway, isTree);
  const drowned = firstDrowned(grid, field, after, tiles, drown);
  if (drowned !== null) return fail(drowned.code, drowned.reason);
  const pieces: DamTilePlan[] = tiles.map((tile) => ({
    x: tile.x,
    y: tile.y,
    w: 1,
    h: 1,
    placeable: placeableId,
    dam: { crest, spillway: tile.x === spillway.x && tile.y === spillway.y, axis: located.axis },
  }));
  const summary = summaryOf(damTitle(placeableId), tiles.length, crest - crestOf(grid, tiles, 0), report);
  const advice = report.overSpillway ? [] : [`The water would leave the valley at ${formatPoint(report.outlet)} before it reached the spillway.`];
  return { ok: true, pieces, summary, advice, lakeTiles: report.lakeTiles, trees: report.trees, spillway, axis: located.axis, crest };
}

type No = { readonly ok: false; readonly code: PlacementRejection; readonly reason: string };

function fail(code: PlacementRejection, reason: string): No {
  return { ok: false, code, reason };
}

function noWaterAt(p: Point): string {
  return `There is no running water at ${formatPoint(p)} for a dam to cross.`;
}

function running(grid: TileGrid, field: WaterField, x: number, y: number): boolean {
  const i = grid.index(x, y);
  return grid.waterAtIndex(i) > 0 && field.standing[i] !== 1;
}

/** The tiles asked for, and which way the dam runs. A single point is laid across the flow. */
function locate(grid: TileGrid, field: WaterField, where: { readonly line?: readonly Point[]; readonly at?: Point }): { ok: true; tiles: Point[]; axis: DamAxis } | No {
  if (where.line !== undefined && where.line.length > 1) {
    const line = [...where.line];
    const axis: DamAxis = line[0]?.y === line[1]?.y ? 'row' : 'column';
    for (const tile of line) {
      if (!grid.inBounds(tile.x, tile.y)) return fail('bad_request', `tile ${formatPoint(tile)} is off the map`);
    }
    if (!line.some((tile) => running(grid, field, tile.x, tile.y))) return fail('no_room', DAM_NO_WATER);
    return { ok: true, tiles: line, axis };
  }
  const at = where.at ?? where.line?.[0];
  if (at === undefined) return fail('bad_request', 'a dam needs a tile or a straight line');
  if (!grid.inBounds(at.x, at.y)) return fail('bad_request', `tile ${formatPoint(at)} is off the map`);
  if (!running(grid, field, at.x, at.y)) return fail('no_room', noWaterAt(at));
  return { ok: true, tiles: [{ x: at.x, y: at.y }], axis: axisAcross(grid, field, at.x, at.y) };
}

/** Across the flow: a stream running east-west gets a dam down a column, and the reverse. */
function axisAcross(grid: TileGrid, field: WaterField, x: number, y: number): DamAxis {
  const next = field.flowsTo[grid.index(x, y)] as number;
  if (next >= 0) {
    const n = grid.pointOf(next);
    if (n.x !== x) return 'column';
    if (n.y !== y) return 'row';
  }
  let alongRow = 0;
  let alongColumn = 0;
  for (const o of ORTHOGONAL) {
    const nx = x + o.dx;
    const ny = y + o.dy;
    if (!grid.inBounds(nx, ny) || !running(grid, field, nx, ny)) continue;
    if (o.dx !== 0) alongRow++;
    else alongColumn++;
  }
  return alongColumn > alongRow ? 'row' : 'column';
}

function step(tile: Point, axis: DamAxis, sign: number): Point {
  return axis === 'row' ? { x: tile.x + sign, y: tile.y } : { x: tile.x, y: tile.y + sign };
}

/**
 * Grows each end until that tile's ground is at least the crest. The crest is the lowest ground
 * under the dam plus the piece's height, so a dip found while extending lowers the crest and the
 * ends are checked again. Tiles past the stream count toward the piece's reach.
 */
function extendToCrest(
  grid: TileGrid,
  field: WaterField,
  start: readonly Point[],
  axis: DamAxis,
  height: number,
  reach: number,
): { ok: true; tiles: Point[]; crest: number } | No {
  const tiles = start.map((tile) => ({ x: tile.x, y: tile.y }));
  const limit = grid.width + grid.height + 4;
  for (let guard = 0; guard < limit; guard++) {
    const crest = crestOf(grid, tiles, height);
    let grew = false;
    for (const sign of [-1, 1]) {
      const end = sign < 0 ? tiles[0] : tiles[tiles.length - 1];
      if (end === undefined || grid.elevationAt(end.x, end.y) >= crest) continue;
      const next = step(end, axis, sign);
      if (!grid.inBounds(next.x, next.y) || dryBeyond(grid, field, tiles, axis, sign, next) > reach) {
        return fail('no_room', DAM_TOO_FLAT);
      }
      if (sign < 0) tiles.unshift(next);
      else tiles.push(next);
      grew = true;
    }
    if (!grew) return { ok: true, tiles, crest };
  }
  return fail('no_room', DAM_TOO_FLAT);
}

function crestOf(grid: TileGrid, tiles: readonly Point[], height: number): number {
  let bed = Infinity;
  for (const tile of tiles) bed = Math.min(bed, grid.elevationAt(tile.x, tile.y));
  return bed + height;
}

/** How many tiles past the outermost running water this end would reach, including `next`. */
function dryBeyond(grid: TileGrid, field: WaterField, tiles: readonly Point[], axis: DamAxis, sign: number, next: Point): number {
  let water = sign < 0 ? tiles[0] : tiles[tiles.length - 1];
  for (const tile of sign < 0 ? tiles : [...tiles].reverse()) {
    if (running(grid, field, tile.x, tile.y)) {
      water = tile;
      break;
    }
  }
  if (water === undefined) return DAM_TIE_LIMIT + 1;
  // Still on the stream: those tiles are the water, not ground beyond it.
  if (running(grid, field, next.x, next.y)) return 0;
  const span = axis === 'row' ? Math.abs(next.x - water.x) : Math.abs(next.y - water.y);
  return running(grid, field, water.x, water.y) ? span : span + DAM_TIE_LIMIT;
}

function lowest(grid: TileGrid, tiles: readonly Point[]): Point {
  let best = tiles[0] as Point;
  for (const tile of tiles) {
    const drop = grid.elevationAt(tile.x, tile.y) - grid.elevationAt(best.x, best.y);
    if (drop < 0 || (drop === 0 && (tile.y < best.y || (tile.y === best.y && tile.x < best.x)))) best = tile;
  }
  return best;
}

interface LakeReport {
  readonly lakeTiles: number;
  readonly trees: number;
  readonly overSpillway: boolean;
  readonly outlet: Point;
}

function describeLake(
  grid: TileGrid,
  before: WaterField,
  after: WaterField,
  dam: readonly Point[],
  spillway: Point,
  isTree: (x: number, y: number) => boolean,
): LakeReport {
  const onDam = new Set(dam.map((tile) => grid.index(tile.x, tile.y)));
  const spill = grid.index(spillway.x, spillway.y);
  let lakeTiles = 0;
  let trees = 0;
  let outlet = -1;
  const counted = new Set<string>();
  for (let i = 0; i < grid.size; i++) {
    const wasStanding = before.standing[i] === 1;
    const nowStanding = after.standing[i] === 1;
    if (nowStanding && !wasStanding && !onDam.has(i)) {
      lakeTiles++;
      const { x, y } = grid.pointOf(i);
      const feature = grid.featureAtIndex(i);
      if (feature !== undefined && !counted.has(feature.id) && isTree(x, y)) {
        counted.add(feature.id);
        trees++;
      }
      const next = after.flowsTo[i] as number;
      if (outlet < 0 && (next === OFF_MAP || (next >= 0 && after.standing[next] !== 1))) outlet = next === OFF_MAP ? i : next;
    }
  }
  const spillFlows = (after.depth[spill] as number) > 0 && after.standing[spill] !== 1;
  const overSpillway = outlet === spill || (outlet < 0 && spillFlows);
  if (!overSpillway && outlet < 0) outlet = nearestNewWater(grid, before, after, spill);
  const outletPoint = outlet >= 0 ? grid.pointOf(outlet) : spillway;
  return { lakeTiles, trees, overSpillway, outlet: outletPoint };
}

function nearestNewWater(grid: TileGrid, before: WaterField, after: WaterField, spill: number): number {
  const from = grid.pointOf(spill);
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < grid.size; i++) {
    if (i === spill || (after.depth[i] as number) === 0 || (before.depth[i] as number) > 0) continue;
    const p = grid.pointOf(i);
    const d = Math.abs(p.x - from.x) + Math.abs(p.y - from.y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

function firstDrowned(
  grid: TileGrid,
  before: WaterField,
  after: WaterField,
  dam: readonly Point[],
  drown: (x: number, y: number) => DamObjection | null,
): DamObjection | null {
  const onDam = new Set(dam.map((tile) => grid.index(tile.x, tile.y)));
  const seen = new Set<string>();
  for (let i = 0; i < grid.size; i++) {
    if (onDam.has(i)) continue;
    const newlyWet = (after.depth[i] as number) > 0 && (before.depth[i] as number) === 0;
    const newlyStanding = after.standing[i] === 1 && before.standing[i] !== 1;
    if (!newlyWet && !newlyStanding) continue;
    const feature = grid.featureAtIndex(i);
    if (feature !== undefined && seen.has(feature.id)) continue;
    if (feature !== undefined) seen.add(feature.id);
    const { x, y } = grid.pointOf(i);
    const why = drown(x, y);
    if (why !== null) return why;
  }
  return null;
}

function summaryOf(title: string, tiles: number, height: number, report: LakeReport): string {
  const lake = `A lake of ${report.lakeTiles} ${report.lakeTiles === 1 ? 'tile' : 'tiles'} would form.`;
  const lost = report.trees === 0 ? '' : report.trees === 1 ? ' 1 tree would be lost.' : ` ${report.trees} trees would be lost.`;
  const leave = report.overSpillway ? ' The water leaves over the spillway.' : '';
  return `${title}, ${tiles} ${tiles === 1 ? 'tile' : 'tiles'}. ${height} ${height === 1 ? 'level' : 'levels'} high. ${lake}${lost}${leave}`;
}
