import type { BridgeConnector, ConstructionConnector, GateConnector, MaskConnector } from './manifest.js';

/**
 * Which piece of a wall, fence, gate, construction site or bridge to draw, from what stands around
 * it. Ported from tools/asset-pipeline/runtime/town.mjs; the tests compare the two.
 */

/** Connection mask: one bit per orthogonal neighbour that connects. */
export const N = 1;
export const E = 2;
export const S = 4;
export const W = 8;

export function connectionMask(isLinked: (x: number, y: number) => boolean, x: number, y: number): number {
  return (isLinked(x, y - 1) ? N : 0) | (isLinked(x + 1, y) ? E : 0) | (isLinked(x, y + 1) ? S : 0) | (isLinked(x - 1, y) ? W : 0);
}

/** The sprite id of a wall or fence cell. `kindAt` names the feature kind on a tile, or null. */
export function connectorPiece(connector: MaskConnector, kindAt: (x: number, y: number) => string | null, x: number, y: number): string | undefined {
  const mask = connectionMask((a, b) => {
    const kind = kindAt(a, b);
    return kind !== null && connector.connectsTo.includes(kind);
  }, x, y);
  return connector.pieces[String(mask)];
}

/** A construction tile links to tiles of the same site, so the pieces tile to any shape. */
export function constructionPiece(connector: ConstructionConnector, stage: string, sameSite: (x: number, y: number) => boolean, x: number, y: number): string | undefined {
  if (!connector.stages.includes(stage)) throw new Error(`unknown construction stage ${stage}`);
  return connector.pieces[stage]?.[String(connectionMask(sameSite, x, y))];
}

/** Gate: east-west when a wall or fence is beside it west or east, else north-south; stone style beside a wall. */
export function gatePiece(connector: GateConnector, kindAt: (x: number, y: number) => string | null, x: number, y: number): string | undefined {
  const linked = (k: string | null): boolean => k !== null && connector.connectsTo.includes(k);
  const w = kindAt(x - 1, y);
  const e = kindAt(x + 1, y);
  const n = kindAt(x, y - 1);
  const s = kindAt(x, y + 1);
  const ew = linked(w) || linked(e) || !(linked(n) || linked(s));
  const sides = ew ? [w, e] : [n, s];
  const style = sides.includes('wall') ? 'wall' : 'fence';
  return connector.pieces[`${ew ? 'ew' : 'ns'}_${style}`];
}

export type BridgeOrientation = 'ew' | 'ns';

/**
 * A bridge carries people across water, so it runs east-west when the water continues north and
 * south of it (a stream flowing north-south) and north-south when the water continues west and
 * east. A lake cell follows the bridge cells beside it, and defaults to east-west.
 */
export function bridgeOrientation(isBridge: (x: number, y: number) => boolean, isWater: (x: number, y: number) => boolean, x: number, y: number): BridgeOrientation {
  const wetOrBridge = (a: number, b: number): boolean => isWater(a, b) || isBridge(a, b);
  const nsWater = isWater(x, y - 1) && isWater(x, y + 1) && !isBridge(x, y - 1) && !isBridge(x, y + 1);
  const ewWater = isWater(x - 1, y) && isWater(x + 1, y) && !isBridge(x - 1, y) && !isBridge(x + 1, y);
  if (nsWater && !ewWater) return 'ew';
  if (ewWater && !nsWater) return 'ns';
  if (isBridge(x - 1, y) || isBridge(x + 1, y)) return 'ew';
  if (isBridge(x, y - 1) || isBridge(x, y + 1)) return 'ns';
  if (!wetOrBridge(x - 1, y) && !wetOrBridge(x + 1, y)) return 'ew';
  if (!wetOrBridge(x, y - 1) && !wetOrBridge(x, y + 1)) return 'ns';
  return 'ew';
}

/** One bridge sprite: anchored on tile (x + dx, y + dy); `deck` goes with the ground, `front` is depth-sorted. */
export interface BridgePiece {
  readonly id: string;
  readonly dx: number;
  readonly dy: number;
  readonly layer: string;
}

export function bridgePieces(connector: BridgeConnector, isBridge: (x: number, y: number) => boolean, isWater: (x: number, y: number) => boolean, x: number, y: number): { orientation: BridgeOrientation; pieces: BridgePiece[] } {
  const orientation = bridgeOrientation(isBridge, isWater, x, y);
  const parts = connector.pieces[orientation];
  const pieces: BridgePiece[] = [];
  const add = (part: Readonly<Record<string, string>> | undefined, dx: number, dy: number): void => {
    for (const [layer, id] of Object.entries(part ?? {})) pieces.push({ id, dx, dy, layer: layer === 'back' ? 'deck' : layer });
  };
  // A landing goes on the bank next to the first and last bridge cell of a run.
  const onBank = (a: number, b: number): boolean => !isBridge(a, b) && !isWater(a, b);
  add(parts['mid'], 0, 0);
  if (orientation === 'ew') {
    if (onBank(x - 1, y)) add(parts['end_w'], -1, 0);
    if (onBank(x + 1, y)) add(parts['end_e'], 1, 0);
  } else {
    if (onBank(x, y - 1)) add(parts['end_n'], 0, -1);
    if (onBank(x, y + 1)) add(parts['end_s'], 0, 1);
  }
  return { orientation, pieces };
}

/** Port of tools/asset-pipeline/runtime/dam.mjs. */
export function damPiece({ axis, spillway, hasBefore, hasAfter }: {
  axis: 'row' | 'column'; spillway: boolean; hasBefore: boolean; hasAfter: boolean;
}): { axis: 'row' | 'column'; piece: string } {
  const piece = !hasBefore && !hasAfter ? 'lone'
    : spillway ? 'spillway'
    : !hasBefore ? 'start'
    : !hasAfter ? 'end'
    : 'middle';
  return { axis, piece };
}
