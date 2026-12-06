// Renders one road crossing a stream on the bridge, from assets/ and the runtime reference logic
// only (terrainOps for the ground, bridgePieces for the pieces). Used by the bridge alignment
// test (runtime/bridge.test.mjs) and by review-bridge.mjs.
//
//   renderBridgeCase(M, load, 'ew' | 'ns', waterTiles, { villager })
//     'ew': a road along row 2 crosses a stream that runs north-south (water `waterTiles` wide).
//     'ns': a road down column 2 crosses a stream that runs east-west.
//   returns { canvas, ground, dirt, roadBand, tile, bridgeCells, placed }
//     canvas   the whole scene (ground, deck layers, optional villager, front layers), an Img
//     ground   the same without any bridge piece; dirt: the same with plain dirt in place of the road (its cobbles are the difference)
//     roadBand [start, end) pixel rows (ew) or columns (ns) of the road tile band
//     placed   every bridge piece: { id, layer, tx, ty, x, y, img, sortY, anchor }
import { Img } from './lib/img.mjs';
import { terrainOps } from './runtime/terrain.mjs';
import { bridgePieces } from './runtime/town.mjs';

const T = 32;

export function renderBridgeCase(M, load, orientation, waterTiles, { villager = null } = {}) {
  const bank = 3, ew = orientation === 'ew';
  const along = bank * 2 + waterTiles, across = 5, mid = 2; // along the road, across it, road index
  const width = ew ? along : across, height = ew ? across : along;
  const wet = (x, y) => (ew ? x >= bank && x < bank + waterTiles : y >= bank && y < bank + waterTiles);
  const onRoad = (x, y) => (ew ? y === mid : x === mid);
  const grid = (surface) => ({ width, height, ground: (x, y) => (onRoad(x, y) ? surface : 'grass'), depth: (x, y) => (wet(x, y) ? 1 : 0) });
  const paint = (g) => {
    const out = new Img(width * T, height * T).fill(0, 0, 0);
    for (const o of terrainOps(M, g)) {
      const s = load(o.file);
      if (o.decal) out.drawAll(s, o.x, o.y); else out.draw(s, o.sx, o.sy, o.w, o.h, o.x, o.y);
    }
    return out;
  };
  const ground = paint(grid('road'));
  const dirtOnly = paint(grid('dirt'));
  // the road band is the longest run, across a bank tile beside the water, of pixels that differ
  // from the same ground in plain dirt, i.e. the cobbles and kerb (the dirt verge under the road is in both)
  let run = null, best = null;
  const probe = bank - 1; // the bank tile next to the water, mid-way along the tile
  for (let k = 0; k <= across * T; k++) {
    let differs = false;
    if (k < across * T) {
      const x = ew ? probe * T + 16 : k, y = ew ? k : probe * T + 16;
      const i = ground.idx(x, y);
      differs = ground.data[i] !== dirtOnly.data[i] || ground.data[i + 1] !== dirtOnly.data[i + 1] || ground.data[i + 2] !== dirtOnly.data[i + 2];
    }
    if (differs) { if (run === null) run = k; } else { if (run !== null && (!best || k - run > best[1] - best[0])) best = [run, k]; run = null; }
  }
  const roadBand = best;

  const isB = (x, y) => wet(x, y) && onRoad(x, y);
  const isW = (x, y) => x >= 0 && y >= 0 && x < width && y < height && wet(x, y);
  const bridgeCells = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (isB(x, y)) bridgeCells.push([x, y]);
  const placed = [];
  for (const [x, y] of bridgeCells) {
    const { orientation: o, pieces } = bridgePieces(M.connectors.bridge_wood, isB, isW, x, y);
    if (o !== orientation) throw new Error(`bridge at ${x},${y} is ${o}, expected ${orientation}`);
    for (const p of pieces) {
      const e = M.features[p.id];
      const tx = x + p.dx, ty = y + p.dy;
      placed.push({ id: p.id, layer: p.layer, tx, ty, x: tx * T + 16 - e.anchor[0], y: ty * T + 32 - e.anchor[1], img: load(e.file), sortY: e.sortY, anchor: e.anchor });
    }
  }
  const canvas = ground.clone();
  for (const p of placed) if (p.layer === 'deck') canvas.drawAll(p.img, p.x, p.y);
  if (villager) {
    const c = bridgeCells[Math.floor(bridgeCells.length / 2)];
    canvas.drawAll(villager, c[0] * T + 16 - 32, c[1] * T + 30 - 61);
  }
  for (const p of placed) if (p.layer === 'front') canvas.drawAll(p.img, p.x, p.y);
  return { canvas, ground, dirt: dirtOnly, roadBand, tile: T, bridgeCells, placed, width, height };
}
