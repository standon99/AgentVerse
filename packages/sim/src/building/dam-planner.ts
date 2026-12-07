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
  readonly absorbed?: true;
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
export const DAM_NO_WATER = 'the line crosses no water';
export const DAM_NO_LAKE = 'a dam here would hold no water: the stream bed climbs too fast upstream';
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
export function repairLegacyDams(grid: TileGrid, preview: () => WaterField): void {
  const legacy = grid.allFeatures().filter((feature) => feature.kind === 'dam' && feature.dam === undefined && feature.site === undefined);
  if (legacy.length === 0) return;
  const field = preview();
  const surfaces = new Map<string, number>();
  for (const feature of legacy) {
    const ground = grid.elevationAt(feature.x, feature.y);
    const index = grid.index(feature.x, feature.y);
    const surface = ground + (field.standing[index] === 1 ? field.depth[index]! : 0);
    surfaces.set(feature.id, surface);
    feature.dam = { group: feature.id, crest: surface + STONE_DAM_HEIGHT, spillway: true, axis: 'row', holding: true };
  }
  joinLoneDams(grid, new Set(legacy.map((feature) => feature.id)), surfaces);
}

/**
 * One-tile dams that stand in a straight line, touching, are one dam: a single wall with a single
 * spillway, not a comb of weirs each letting the water through. This is what a row of the old
 * one-tile dams was meant to be, and what a dam put down tile by tile by hand becomes. Rows are
 * joined first, then columns among what is left. Dams the planner laid (more than one tile) are
 * never touched. Returns each tile it changed, with a copy of how it was, so the change can be announced.
 */
export function joinLoneDams(grid: TileGrid, eligible?: ReadonlySet<string>, surfaces?: ReadonlyMap<string, number>): { before: Feature; feature: Feature }[] {
  const changed: { before: Feature; feature: Feature }[] = [];
  const tilesInGroup = new Map<string, number>();
  for (const feature of grid.allFeatures()) {
    if (feature.kind === 'dam' && feature.dam !== undefined) tilesInGroup.set(feature.dam.group, (tilesInGroup.get(feature.dam.group) ?? 0) + 1);
  }
  const isLone = (x: number, y: number): Feature | undefined => {
    if (!grid.inBounds(x, y)) return undefined;
    const feature = grid.featureAt(x, y);
    if (feature === undefined || feature.kind !== 'dam' || feature.dam === undefined || feature.site !== undefined) return undefined;
    return feature.pendingDam === undefined && (eligible === undefined || eligible.has(feature.id)) && tilesInGroup.get(feature.dam.group) === 1 ? feature : undefined;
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
        const base = surfaces === undefined ? bed : Math.max(...run.map((feature) => surfaces.get(feature.id)!));
        const group = (run[0] as Feature).id;
        run.forEach((feature, k) => {
          const before = copyFeature(feature);
          feature.dam = { group, crest: base + STONE_DAM_HEIGHT, spillway: k === spillway, axis, holding: true };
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
  /** Tiles where the lake forms or rises, for tests that check the preview against the world. */
  readonly lakeTiles: number;
  readonly trees: number;
  readonly spillway: Point;
  readonly axis: DamAxis;
  readonly crest: number;
}

export type DamOutcome = DamDraft | { readonly ok: false; readonly code: PlacementRejection; readonly reason: string };

/**
 * Plans a straight dam. `line` is the row or column the user dragged (one tile is a click, and
 * then the dam crosses the stream or the narrower span of the pond). Extend both ends to high
 * ground. The spillway goes over the lowest wet ground on the line.
 */
export function planDam(
  grid: TileGrid,
  field: WaterField,
  placeableId: string,
  where: { readonly line?: readonly Point[]; readonly at?: Point },
  blocked: (x: number, y: number, absorbed: boolean) => DamObjection | null,
  drown: (x: number, y: number) => DamObjection | null,
  isTree: (x: number, y: number) => boolean,
  preview: (raised: ReadonlyMap<number, number>) => WaterField,
): DamOutcome {
  const height = damHeight(placeableId);
  const located = locate(grid, field, where);
  if (!located.ok) return located;
  const openGroups = new Set(grid.allFeatures().flatMap((feature) => feature.site?.dam ? [feature.site.dam.group] : []));
  const absorbable = (tile: Point, axis: DamAxis): boolean => {
    const feature = grid.featureAt(tile.x, tile.y);
    return feature?.kind === 'dam' && feature.dam?.axis === axis &&
      feature.pendingDam === undefined && !openGroups.has(feature.dam.group);
  };
  const reach = placeableId === 'great_dam' ? GREAT_DAM_TIE_LIMIT : DAM_TIE_LIMIT;
  let tied = false;
  for (let candidate = height; candidate >= 2; candidate--) {
    const spans = located.axes.flatMap((axis) => {
      const span = extendToCrest(grid, field, located.tiles, axis, candidate, reach, (tile) => absorbable(tile, axis));
      return span === null ? [] : [{ ...span, axis }];
    }).sort((a, b) => a.tiles.length - b.tiles.length);
    const span = spans[0];
    if (span === undefined) continue;
    tied = true;
    const { tiles, crest, axis } = span;
    for (const tile of tiles) {
      const why = blocked(tile.x, tile.y, absorbable(tile, axis));
      if (why !== null) return fail(why.code, why.reason);
    }
    const spillway = lowest(grid, tiles.filter((tile) => wet(grid, field, tile)));
    const raised = new Map<number, number>();
    const pieces: DamTilePlan[] = tiles.map((tile) => {
      const opening = tile.x === spillway.x && tile.y === spillway.y;
      raised.set(grid.index(tile.x, tile.y), damWaterElevation(grid.elevationAt(tile.x, tile.y), crest, opening));
      return {
        ...tile, w: 1, h: 1, placeable: placeableId,
        ...(absorbable(tile, axis) ? { absorbed: true as const } : {}),
        dam: { crest, spillway: opening, axis },
      };
    });
    const after = preview(raised);
    const report = describeLake(grid, field, after, tiles, spillway, isTree);
    if (report.lakeTiles === 0) continue;
    const drowned = firstDrowned(grid, field, after, tiles, drown);
    if (drowned !== null) return fail(drowned.code, drowned.reason);
    const summary = summaryOf(damTitle(placeableId), tiles.length, candidate, report);
    const advice = report.overSpillway ? [] : [`The water would leave the valley at ${formatPoint(report.outlet)} before it reached the spillway.`];
    return { ok: true, pieces, summary, advice, lakeTiles: report.lakeTiles, trees: report.trees, spillway, axis, crest };
  }
  return fail('no_room', tied ? DAM_NO_LAKE : DAM_TOO_FLAT);
}

type No = { readonly ok: false; readonly code: PlacementRejection; readonly reason: string };

function fail(code: PlacementRejection, reason: string): No {
  return { ok: false, code, reason };
}

function noWaterAt(p: Point): string {
  return `There is no water at ${formatPoint(p)} for a dam to cross.`;
}

function wet(grid: TileGrid, field: WaterField, tile: Point): boolean {
  return field.depth[grid.index(tile.x, tile.y)]! > 0;
}

function running(grid: TileGrid, field: WaterField, x: number, y: number): boolean {
  const i = grid.index(x, y);
  return grid.waterAtIndex(i) > 0 && field.standing[i] !== 1;
}

/** The tiles asked for, and which axes the planner can try. */
function locate(grid: TileGrid, field: WaterField, where: { readonly line?: readonly Point[]; readonly at?: Point }): { ok: true; tiles: Point[]; axes: readonly DamAxis[] } | No {
  if (where.line !== undefined && where.line.length > 1) {
    const line = [...where.line];
    const axis: DamAxis = line[0]?.y === line[1]?.y ? 'row' : 'column';
    for (const tile of line) {
      if (!grid.inBounds(tile.x, tile.y)) return fail('bad_request', `tile ${formatPoint(tile)} is off the map`);
    }
    if (!line.some((tile) => wet(grid, field, tile))) return fail('no_room', DAM_NO_WATER);
    line.sort((a, b) => a.y - b.y || a.x - b.x);
    return { ok: true, tiles: line, axes: [axis] };
  }
  const at = where.at ?? where.line?.[0];
  if (at === undefined) return fail('bad_request', 'a dam needs a tile or a straight line');
  if (!grid.inBounds(at.x, at.y)) return fail('bad_request', `tile ${formatPoint(at)} is off the map`);
  if (!wet(grid, field, at)) return fail('no_room', noWaterAt(at));
  const axes: DamAxis[] = field.standing[grid.index(at.x, at.y)] === 1
    ? ['row', 'column']
    : [axisAcross(grid, field, at.x, at.y)];
  return { ok: true, tiles: [at], axes };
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

/** Include the wet span first, then look for a high bank within reach of each end. */
function extendToCrest(
  grid: TileGrid,
  field: WaterField,
  start: readonly Point[],
  axis: DamAxis,
  height: number,
  reach: number,
  absorbable: (tile: Point) => boolean,
): { tiles: Point[]; crest: number } | null {
  const tiles = [...start];
  const end = (sign: number): Point => tiles[sign < 0 ? 0 : tiles.length - 1]!;
  const add = (tile: Point, sign: number): void => {
    if (sign < 0) tiles.unshift(tile);
    else tiles.push(tile);
  };
  const inBounds = (tile: Point): boolean => grid.inBounds(tile.x, tile.y);
  const includeWetOrDam = (sign: number): boolean => {
    let foundWater = false;
    for (let next = step(end(sign), axis, sign);
      inBounds(next) && (wet(grid, field, next) || absorbable(next));
      next = step(end(sign), axis, sign)) {
      add(next, sign);
      foundWater ||= wet(grid, field, next);
    }
    return foundWater;
  };
  for (const sign of [-1, 1]) includeWetOrDam(sign);
  for (;;) {
    const course = tiles.filter((tile) => wet(grid, field, tile));
    const crest = Math.min(...course.map((tile) => {
      const index = grid.index(tile.x, tile.y);
      const ground = grid.elevationAt(tile.x, tile.y);
      if (field.standing[index] !== 1) return ground;
      // On an old wall, depth is measured from the dam elevation the water sees.
      const dam = grid.featureAtIndex(index)?.dam;
      const bed = dam?.holding ? damWaterElevation(ground, dam.crest, dam.spillway) : ground;
      return bed + field.depth[index]!;
    })) + height;
    let foundWater = false;
    let tied = true;
    for (const sign of [-1, 1]) {
      const lastWet = course[sign < 0 ? 0 : course.length - 1]!;
      while (wet(grid, field, end(sign)) || grid.elevationAt(end(sign).x, end(sign).y) < crest) {
        const next = step(end(sign), axis, sign);
        if (!inBounds(next) || Math.abs(next.x - lastWet.x) + Math.abs(next.y - lastWet.y) > reach) {
          tied = false;
          break;
        }
        add(next, sign);
        const moreWater = includeWetOrDam(sign);
        if (wet(grid, field, next) || moreWater) {
          foundWater = true;
          break;
        }
      }
      if (foundWater) break;
    }
    if (!foundWater) return tied ? { tiles, crest } : null;
  }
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
  readonly rise: number;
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
  let rise = 0;
  let newDepth = 0;
  let trees = 0;
  let outlet = -1;
  const counted = new Set<string>();
  for (let i = 0; i < grid.size; i++) {
    const wasStanding = before.standing[i] === 1;
    const nowStanding = after.standing[i] === 1;
    const increase = after.depth[i]! - (wasStanding ? before.depth[i]! : 0);
    if (nowStanding && increase > 0 && !onDam.has(i)) {
      if (before.depth[i]! > 0) rise = Math.max(rise, increase);
      else newDepth = Math.max(newDepth, increase);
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
  return { lakeTiles, rise: rise || newDepth, trees, overSpillway, outlet: outletPoint };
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
  const rise = ` Water rises ${report.rise} ${report.rise === 1 ? 'level' : 'levels'} behind the dam.`;
  const lost = report.trees === 0 ? '' : report.trees === 1 ? ' 1 tree would be lost.' : ` ${report.trees} trees would be lost.`;
  const leave = report.overSpillway ? ' The water leaves over the spillway.' : '';
  return `${title}, ${tiles} ${tiles === 1 ? 'tile' : 'tiles'}. ${height} ${height === 1 ? 'level' : 'levels'} high. ${lake}${rise}${lost}${leave}`;
}
