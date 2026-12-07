import { ORTHOGONAL } from '../core/geometry.js';
import type { FeatureKind, KindRegistries } from '../world/kinds.js';
import type { MapView } from '../world/map-view.js';

export type SitingStrength = 'constraint' | 'recommendation';

export type SitingRule =
  /**
   * A road within `within` tiles. `rise` counts the rows a tall building's picture covers behind it as
   * part of it, so a building south of a street is "beside" it when its roof ends just below the road.
   */
  | { readonly type: 'beside_road'; readonly within: number; readonly rise?: number }
  | { readonly type: 'at_junction'; readonly within: number }
  | { readonly type: 'front_clear' }
  /** No road, building or monument (a fountain, a statue) in the `rows` rows straight behind (north of) the piece: its picture would hide them. */
  | { readonly type: 'back_clear'; readonly rows: number }
  /** Nothing in the row straight in front (south) of a building people go into, within its columns: that is its doorstep. */
  | { readonly type: 'off_doorstep' }
  /** The other side of `off_doorstep`, for a building: nothing built already stands in the row straight in front of it. */
  | { readonly type: 'doorstep_free' }
  /** No tall building in the `rows` rows straight in front (south of) the piece: that one's roof would hide this one. */
  | { readonly type: 'not_hidden'; readonly rows: number }
  /** No road closer than `atLeast` tiles: room for a fence or wall round the piece. */
  | { readonly type: 'away_from_road'; readonly atLeast: number }
  | { readonly type: 'near_feature'; readonly kinds: readonly string[]; readonly within: number }
  | { readonly type: 'near_ground'; readonly grounds: readonly string[]; readonly within: number }
  | { readonly type: 'near_water'; readonly within: number }
  | { readonly type: 'away_from_feature'; readonly kinds: readonly string[]; readonly atLeast: number };

export interface SitingRequirement {
  readonly rule: SitingRule;
  /** Another way to satisfy the same requirement. */
  readonly alternative?: SitingRule;
  readonly strength: SitingStrength;
  /** How much a recommendation matters when spots are compared (1 to 10). Ignored for constraints. */
  readonly weight: number;
  readonly say: string;
  /** Left out of the orchestrator's catalogue: geometry the planner settles by itself. Still given as advice. */
  readonly quiet?: boolean;
}

type RoadView = Pick<MapView, 'inBounds' | 'groundAt' | 'featureAt'>;

export interface SitingView extends RoadView, Pick<MapView, 'waterAt'> {
  readonly featureKind: (id: string) => Pick<FeatureKind, 'blocksMovement' | 'tags'> | undefined;
}

export function sitingView(map: RoadView & Pick<MapView, 'waterAt'>, kinds: KindRegistries): SitingView {
  return {
    inBounds: (x, y) => map.inBounds(x, y),
    groundAt: (x, y) => map.groundAt(x, y),
    waterAt: (x, y) => map.waterAt(x, y),
    featureAt: (x, y) => map.featureAt(x, y),
    featureKind: (id) => kinds.features.get(id),
  };
}

export interface SitingReport {
  readonly broken: readonly SitingRequirement[];
  readonly unmet: readonly SitingRequirement[];
  readonly penalty: number;
}

export type Footprint = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

export function isRoadOrBridge(view: RoadView, x: number, y: number): boolean {
  return view.inBounds(x, y) && (view.groundAt(x, y) === 'road' || view.featureAt(x, y)?.kind === 'bridge');
}

/** Whether the tile holds a feature with one of the tags, or a building site. */
function holdsTagged(view: SitingView, x: number, y: number, wanted: readonly string[]): boolean {
  if (!view.inBounds(x, y)) return false;
  const feature = view.featureAt(x, y);
  const tags = feature === undefined ? undefined : view.featureKind(feature.kind)?.tags;
  return tags !== undefined && (tags.includes('site') || wanted.some((tag) => tags.includes(tag)));
}

/** Worth not hiding: any building (a stall and a well included) and any monument (a fountain, a statue). */
const isWorthSeeing = (view: SitingView, x: number, y: number): boolean => holdsTagged(view, x, y, ['building', 'monument']);
/** Tall enough to hide what stands behind it: a building people go into (a stall or a well is not). */
const isTallBuilding = (view: SitingView, x: number, y: number): boolean => holdsTagged(view, x, y, ['shelter']);

/** Whether any tile in rows `fromY` (inclusive) to `toY` (exclusive), in the footprint's columns, passes the test. */
function someInRows(f: Footprint, fromY: number, toY: number, test: (x: number, y: number) => boolean): boolean {
  for (let y = fromY; y < toY; y++) {
    for (let x = f.x; x < f.x + f.w; x++) if (test(x, y)) return true;
  }
  return false;
}

export function isRoadNode(view: RoadView, x: number, y: number): boolean {
  if (!isRoadOrBridge(view, x, y)) return false;
  const neighbours = ORTHOGONAL.filter(({ dx, dy }) => isRoadOrBridge(view, x + dx, y + dy)).length;
  return neighbours === 1 || neighbours >= 3;
}

/** Scan only tiles inside the rule's Chebyshev radius. */
function someWithin(view: SitingView, f: Footprint, within: number, test: (x: number, y: number) => boolean): boolean {
  const radius = Math.floor(within);
  if (radius < 0) return false;
  for (let y = f.y - radius; y < f.y + f.h + radius; y++) {
    for (let x = f.x - radius; x < f.x + f.w + radius; x++) {
      if (view.inBounds(x, y) && test(x, y)) return true;
    }
  }
  return false;
}

/** The footprint with the rows its picture covers behind it. */
function withRise(f: Footprint, rise: number): Footprint {
  const rows = Math.max(0, Math.floor(rise));
  return { x: f.x, y: f.y - rows, w: f.w, h: f.h + rows };
}

/**
 * Whether the tile is in the row just south of a building people go into, within its columns. The
 * building at the piece's own footprint (`own`, or `null` for a piece with no footprint of its own, such
 * as a ring of fence) is the piece itself and never counts; a building site does not.
 */
export function isOnDoorstep(view: SitingView, own: Footprint | null, x: number, y: number): boolean {
  if (!view.inBounds(x, y - 1)) return false;
  const feature = view.featureAt(x, y - 1);
  if (feature === undefined || view.featureKind(feature.kind)?.tags.includes('shelter') !== true) return false;
  if (own !== null && feature.x === own.x && feature.y === own.y && feature.w === own.w && feature.h === own.h) return false;
  return y === feature.y + feature.h && x >= feature.x && x < feature.x + feature.w;
}

/** Something built that would sit across a doorstep: a prop or another building, but not a bridge or gate, which are walked through. */
function standsInTheWay(view: SitingView, x: number, y: number): boolean {
  if (!view.inBounds(x, y)) return false;
  const feature = view.featureAt(x, y);
  const tags = feature === undefined ? undefined : view.featureKind(feature.kind)?.tags;
  return tags !== undefined && (tags.includes('built') || tags.includes('site')) && !tags.includes('crossing');
}

function meetsRule(view: SitingView, rule: SitingRule, f: Footprint): boolean {
  switch (rule.type) {
    case 'beside_road':
      return someWithin(view, withRise(f, rule.rise ?? 0), rule.within, (x, y) => isRoadOrBridge(view, x, y));
    case 'at_junction':
      return someWithin(view, f, rule.within, (x, y) => isRoadNode(view, x, y));
    case 'front_clear': {
      const y = f.y + f.h;
      for (let x = f.x; x < f.x + f.w; x++) {
        if (!view.inBounds(x, y) || view.waterAt(x, y) > 0) return false;
        const feature = view.featureAt(x, y);
        if (feature && view.featureKind(feature.kind)?.blocksMovement === true) return false;
      }
      return true;
    }
    case 'back_clear':
      return !someInRows(f, f.y - Math.floor(rule.rows), f.y, (x, y) => isRoadOrBridge(view, x, y) || isWorthSeeing(view, x, y));
    case 'off_doorstep':
      return !someInRows(f, f.y, f.y + f.h, (x, y) => isOnDoorstep(view, f, x, y));
    case 'doorstep_free':
      return !someInRows(f, f.y + f.h, f.y + f.h + 1, (x, y) => standsInTheWay(view, x, y));
    case 'not_hidden':
      return !someInRows(f, f.y + f.h, f.y + f.h + Math.floor(rule.rows), (x, y) => isTallBuilding(view, x, y));
    case 'away_from_road':
      return !someWithin(view, f, Math.ceil(rule.atLeast) - 1, (x, y) => isRoadOrBridge(view, x, y));
    case 'near_feature':
      return someWithin(view, f, rule.within, (x, y) => {
        const feature = view.featureAt(x, y);
        return feature !== undefined && rule.kinds.includes(feature.kind);
      });
    case 'near_ground':
      return someWithin(view, f, rule.within, (x, y) => rule.grounds.includes(view.groundAt(x, y)));
    case 'near_water':
      return someWithin(view, f, rule.within, (x, y) => view.waterAt(x, y) > 0);
    case 'away_from_feature':
      return !someWithin(view, f, Math.ceil(rule.atLeast) - 1, (x, y) => {
        const feature = view.featureAt(x, y);
        if (!feature || !rule.kinds.includes(feature.kind)) return false;
        return feature.x !== f.x || feature.y !== f.y || feature.w !== f.w || feature.h !== f.h;
      });
  }
}

export function assessSiting(view: SitingView, siting: readonly SitingRequirement[], footprint: Footprint): SitingReport {
  const broken: SitingRequirement[] = [];
  const unmet: SitingRequirement[] = [];
  let penalty = 0;
  for (const requirement of siting) {
    if (meetsRule(view, requirement.rule, footprint) ||
      (requirement.alternative !== undefined && meetsRule(view, requirement.alternative, footprint))) continue;
    if (requirement.strength === 'constraint') broken.push(requirement);
    else {
      unmet.push(requirement);
      penalty += requirement.weight;
    }
  }
  return { broken, unmet, penalty };
}

export function sitingSentence(title: string, requirement: SitingRequirement): string {
  const name = title.toLowerCase();
  return `A${/^[aeiou]/.test(name) ? 'n' : ''} ${name} ${requirement.say}.`;
}
