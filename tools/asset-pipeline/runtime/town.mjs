// Reference logic for town pieces: walls, fences, gates, construction sites and
// bridges. Plain JavaScript, no dependencies, meant to be ported.
//
// Connection mask: one bit per orthogonal neighbour that connects.
export const N = 1, E = 2, S = 4, W = 8;

// isLinked(x, y) -> true if the piece at (x, y) connects to this one.
export function connectionMask(isLinked, x, y) {
  return (isLinked(x, y - 1) ? N : 0) | (isLinked(x + 1, y) ? E : 0) | (isLinked(x, y + 1) ? S : 0) | (isLinked(x - 1, y) ? W : 0);
}

// Walls, fences and construction tiles: the sprite id for a cell.
//   connector = manifest.connectors.wall_stone | fence_wood
//   kindAt(x, y) -> the kind on that tile ('wall', 'gate', 'fence', ... or null)
export function connectorPiece(connector, kindAt, x, y) {
  const mask = connectionMask((a, b) => connector.connectsTo.includes(kindAt(a, b)), x, y);
  return connector.pieces[mask];
}

// Construction tiles of one site: link to tiles of the same site.
export function constructionPiece(connector, stage, sameSite, x, y) {
  if (!connector.stages.includes(stage)) throw new Error(`unknown construction stage ${stage}`);
  return connector.pieces[stage][connectionMask(sameSite, x, y)];
}

// Gate: runs east-west when a wall or fence is beside it west or east, else north-south.
// Stone style when any of those neighbours is a wall.
export function gatePiece(connector, kindAt, x, y) {
  const linked = (k) => connector.connectsTo.includes(k);
  const w = kindAt(x - 1, y), e = kindAt(x + 1, y), n = kindAt(x, y - 1), s = kindAt(x, y + 1);
  const ew = linked(w) || linked(e) || !(linked(n) || linked(s));
  const sides = ew ? [w, e] : [n, s];
  const style = sides.includes('wall') ? 'wall' : 'fence';
  return connector.pieces[`${ew ? 'ew' : 'ns'}_${style}`];
}

// Bridge pieces for one bridge cell.
//   isBridge(x, y), isWater(x, y): what is on the neighbouring tiles
// Returns { orientation: 'ew' | 'ns', pieces: [{ id, dx, dy, layer }] } where (dx, dy) is the
// tile the piece is anchored on, relative to this cell, and layer is 'deck' (drawn with the
// ground, under villagers) or 'front' (depth-sorted with villagers by its sortY).
// Orientation: a bridge carries people across the water, so it runs east-west when the water
// continues north and south of it (a stream flowing north-south), and north-south when the water
// continues west and east. A cell whose neighbours do not decide (a lake) follows the bridge
// cells beside it, and east-west if nothing decides.
export function bridgeOrientation(isBridge, isWater, x, y) {
  const wetOrBridge = (a, b) => isWater(a, b) || isBridge(a, b);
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

export function bridgePieces(connector, isBridge, isWater, x, y) {
  const o = bridgeOrientation(isBridge, isWater, x, y);
  const P = connector.pieces[o];
  const pieces = [];
  const add = (part, dx, dy) => { for (const [layer, id] of Object.entries(part)) pieces.push({ id, dx, dy, layer: layer === 'back' ? 'deck' : layer }); };
  // a landing goes on the bank next to the first and last bridge cell of the run
  const onBank = (a, b) => !isBridge(a, b) && !isWater(a, b);
  add(P.mid, 0, 0);
  if (o === 'ew') {
    if (onBank(x - 1, y)) add(P.end_w, -1, 0);
    if (onBank(x + 1, y)) add(P.end_e, 1, 0);
  } else {
    if (onBank(x, y - 1)) add(P.end_n, 0, -1);
    if (onBank(x, y + 1)) add(P.end_s, 0, 1);
  }
  return { orientation: o, pieces };
}
