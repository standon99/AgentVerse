// The comparison scene: same layout for every style. 640x360 native,
// 32px tiles (20 x 11.25). Everything that stands up is y-sorted by its base.
import { Img } from './img.mjs';
import { T, GRASS, WATER, DIRT_FILLS, paintRegion, paintFill, hash } from './terrain.mjs';
import { drawText, textWidth } from './font.mjs';

export const W = 640;
export const H = 360;
const COLS = 20;
const ROWS = 12;

// ---------- map ----------
// stream down cols 10-12 into a pond (rows 9+, cols 5-12); path along rows 6-7
// from the town hall door, over the bridge, past the hut, bending south at cols 15-16.
export const isWater = (c, r) => (c >= 10 && c <= 12 && r <= 8) || (r >= 9 && c >= 5 && c <= 12);
export const isPath = (c, r) => (r >= 6 && r <= 7 && c <= 18 && !(c >= 10 && c <= 12)) || (c >= 15 && c <= 16 && r >= 8);
const isGrass = (c, r) => !isPath(c, r);

// ---------- sprite crops (source rects, trimmed to their alpha bounds) ----------
export function trimmed(img, x, y, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let yy = 0; yy < h; yy++)
    for (let xx = 0; xx < w; xx++) {
      const sx = x + xx, sy = y + yy;
      if (sx >= img.w || sy >= img.h) continue;
      if (img.data[img.idx(sx, sy) + 3] > 8) {
        if (xx < x0) x0 = xx; if (yy < y0) y0 = yy; if (xx > x1) x1 = xx; if (yy > y1) y1 = yy;
      }
    }
  if (x1 < 0) throw new Error(`empty crop ${x},${y},${w},${h}`);
  return img.crop(x + x0, y + y0, x1 - x0 + 1, y1 - y0 + 1);
}

// kit.rv: Revised reader; kit.season: 'spring'|'summer'|'autumn'
function loadKit(rv, season) {
  const S = (f, entry) => rv.img(f, entry);
  const terrain = S(`Terrain/terrain_${season}.png`, 'Terrain');
  const trees = S(`Terrain/trees_${season}.png`, 'Trees');
  const plants = S(`Terrain/plants_${season}.png`, 'Plants');
  const wild = S(`Terrain/wildflowers_${season}.png`, 'Wildflowers');
  const k = {
    terrain,
    wild,
    hall: S('Structure/Structures/Brick House A.png', 'Brick House A'),
    hut: S('Structure/Structures/Brick House B.png', 'Brick House B'),
    bridge: trimmed(S('Structure/Bridges/Wood Bridge A - Rails.png', 'Wood Bridge A'), 128, 0, 96, 96),
    fence: S('Structure/Fences/Plain Fence A.png', 'Plain Fence A'),
    ripple: trimmed(S('FX/WaterRipple.png', 'Water Ripple'), 32, 0, 32, 32),
    roundTree: trimmed(trees, 128, 0, 96, 128),
    tallTree: trimmed(trees, 320, 0, 96, 160),
    pine: trimmed(trees, 128, 384, 96, 128),
    treeShadow: trimmed(trees, 0, 80, 96, 48),
    bush: trimmed(plants, 0, 0, 32, 32),
    bush2: trimmed(plants, 32, 32, 32, 32),
    leafy: trimmed(plants, 64, 0, 32, 32),
    broad: trimmed(plants, 160, 32, 32, 32),
    shrub: trimmed(plants, 192, 0, 32, 32),
    cypress: trimmed(plants, 0, 64, 32, 64),
    fern: trimmed(plants, 192, 64, 64, 64),
    tallGrass: trimmed(plants, 256, 32, 32, 32),
    reeds: trimmed(plants, 352, 0, 32, 64),
    lily: trimmed(plants, 384, 64, 32, 32),
    lilySmall: trimmed(plants, 384, 96, 32, 32),
    cattail: trimmed(plants, 448, 64, 32, 32),
    sawhorse: trimmed(S('Objects/Furniture/Sawhorse.png', 'Sawhorse'), 0, 0, 32, 48),
    planks: trimmed(S('Objects/Small Items/Lumber.png', 'Lumber'), 0, 64, 64, 32),
    plankLoose: trimmed(S('Objects/Small Items/Lumber.png', 'Lumber'), 192, 64, 64, 32),
    crate: trimmed(S("Objects/Furniture/Crate.png", "Crate"), 0, 0, 32, 32),
    barrel: trimmed(S('Objects/Furniture/Barrel.png', 'Barrel'), 0, 0, 32, 64),
    lamp: trimmed(S('Objects/Furniture/Lighting, Outdoors.png', 'Lighting, Outdoors'), 0, 0, 32, 96),
  };
  return k;
}

// villagers: { role: {frame: Img, size: 64|128, facing} }, opts.palette: optional fn(img)
export function renderScene(rv, season, villagers, { lock = null, bubbleText = 'Done!' } = {}) {
  const k = loadKit(rv, season);
  const img = new Img(W, H).fill(0, 0, 0);

  // ground: dirt everywhere, grass autotiled over it, water autotiled over that
  paintFill(img, k.terrain, DIRT_FILLS, COLS, ROWS);
  paintRegion(img, k.terrain, GRASS, isGrass, COLS, ROWS);
  paintRegion(img, k.terrain, WATER, isWater, COLS, ROWS);

  // flat ground decoration: wildflowers (16px cells) on open grass
  const busy = (x, y) => {
    const c = Math.floor(x / T), r = Math.floor(y / T);
    if (isPath(c, r) || isWater(c, r)) return true;
    for (let dc = -1; dc <= 1; dc++) for (let dr = -1; dr <= 1; dr++) if (isWater(c + dc, r + dr) || isPath(c + dc, r + dr)) return true;
    if (x < 270 && y < 215) return true; // town hall footprint
    if (x > 440 && y < 200) return true; // hut footprint
    if (x > 536 && y > 262) return true; // work yard
    return false;
  };
  for (let i = 0; i < 70; i++) {
    const x = Math.floor(hash(i, 1, 11) * (W - 16));
    const y = Math.floor(hash(i, 2, 13) * (H - 16));
    if (busy(x + 8, y + 12)) continue;
    const col = Math.floor(hash(i, 3, 17) * 9);
    const row = Math.floor(hash(i, 4, 19) * 10);
    img.draw(k.wild, col * 16, row * 16, 16, 16, x, y);
  }

  // water dressing
  const flat = (s, x, y) => img.drawAll(s, x, y);
  flat(k.lily, 196, 312);
  flat(k.lilySmall, 238, 336);
  flat(k.lily, 300, 300);
  flat(k.cattail, 168, 290);
  flat(k.bridge, 320, 256 - k.bridge.h + 6);

  // standing things, y-sorted by base
  const items = [];
  const put = (s, cx, baseY, extra = {}) => items.push({ s, x: Math.round(cx - s.w / 2), y: baseY - s.h, base: baseY, ...extra });
  const putAt = (s, x, y, base) => items.push({ s, x, y, base });

  // buildings
  putAt(k.hall, 8, 0, 192);
  putAt(k.hut, 448, 2, 194);
  // trees (with soft shadow)
  const tree = (s, cx, baseY) => {
    flat(k.treeShadow, cx - k.treeShadow.w / 2, baseY - k.treeShadow.h + 6);
    put(s, cx, baseY);
  };
  tree(k.roundTree, 296, 104);
  tree(k.tallTree, 24, 392);
  tree(k.pine, 640, 150);
  // planting along the buildings and banks
  put(k.bush, 22, 200); put(k.bush2, 140, 200); put(k.bush, 196, 199); put(k.leafy, 230, 197);
  put(k.shrub, 455, 198); put(k.bush, 620, 200);
  put(k.cypress, 425, 186);
  put(k.reeds, 330, 150); put(k.tallGrass, 410, 124); put(k.tallGrass, 334, 60);
  put(k.tallGrass, 150, 290); put(k.broad, 64, 296);
  put(k.lamp, 268, 190);
  // fence segment south of the path, west end (tiles: left end, middle x2, right end)
  for (let i = 0; i < 4; i++) {
    const sx = i === 0 ? 0 : i === 3 ? 64 : 32;
    items.push({ s: k.fence, sx, sy: 64, sw: 32, sh: 32, x: 6 + i * 32, y: 262, base: 292 });
  }
  // work yard (no construction-stage art exists; lumber, sawhorse and crates stand in)
  put(k.planks, 614, 358);
  put(k.sawhorse, 566, 330);
  put(k.plankLoose, 566, 322);
  put(k.crate, 624, 296);
  put(k.barrel, 562, 282);

  // villagers: anchor = feet. 64px frames have feet at y 61 (x 32); 128px tool frames are offset +32.
  const positions = {
    speaker: [300, 242],
    walker: [474, 238],
    fisher: [440, 328],
    hammerer: [602, 336],
    idle: [306, 178],
    idle2: [110, 322],
  };
  const placed = {};
  for (const [slot, v] of Object.entries(villagers)) {
    const [fx, fy] = positions[slot];
    const off = v.frame.w === 128 ? 32 : 0;
    const x = fx - 32 - off;
    const y = fy - 61 - off;
    if (v.shadow) items.push({ s: v.shadow, x: fx - 32, y: fy - 61, base: fy - 0.5 });
    items.push({ s: v.frame, x, y, base: fy });
    placed[slot] = { x, y, fx, fy, frame: v.frame };
  }
  items.sort((a, b) => a.base - b.base);
  for (const it of items) {
    if (it.sw) img.draw(it.s, it.sx, it.sy, it.sw, it.sh, it.x, it.y);
    else img.drawAll(it.s, it.x, it.y);
  }

  // ripple where the fishing line meets the water (only when the fisher holds a rod)
  if (villagers.fisher?.rodTip) {
    const p = placed.fisher;
    const tip = villagers.fisher.rodTip;
    const tx = p.x + tip[0];
    const ty = p.y + tip[1];
    // the rod sprite has no line: draw a 1px line (code-drawn) down to a ripple (LPC Revised FX)
    for (let y = ty + 1; y < ty + 24; y++) img.blendPx(tx, y, 230, 236, 226, 150);
    img.drawAll(k.ripple, tx - Math.floor(k.ripple.w / 2), ty + 24 - Math.floor(k.ripple.h / 2));
  }

  let out = img;
  if (lock) out = lock(out);

  // speech bubble above the speaker (drawn after any palette lock so it stays neutral)
  if (placed.speaker) {
    const p = placed.speaker;
    const top = topOf(p.frame) + p.y;
    drawBubble(out, p.fx, top - 3, bubbleText);
  }
  return out;
}

export function topOf(frame) {
  for (let y = 0; y < frame.h; y++) for (let x = 0; x < frame.w; x++) if (frame.data[frame.idx(x, y) + 3] > 0) return y;
  return 0;
}

// Light rounded box, dark 1px outline, small tail pointing down at (tipX, tipY).
export function drawBubble(img, tipX, tipY, text) {
  const ink = [43, 33, 40, 255];
  const paper = [255, 250, 236, 255];
  const tw = textWidth(text);
  const w = tw + 10;
  const h = 7 + 8;
  const x0 = Math.round(tipX - w / 2);
  const y0 = tipY - 5 - h;
  // body with 2px-rounded corners
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const corner = (x < 2 || x >= w - 2) && (y < 2 || y >= h - 2);
      const cut = corner && ((x === 0 || x === w - 1) && (y === 0 || y === h - 1) || (x === 0 || x === w - 1) && (y === 1 || y === h - 2) || (y === 0 || y === h - 1) && (x === 1 || x === w - 2));
      if (cut) continue;
      const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1 ||
        (corner && ((x === 1 && (y === 1 || y === h - 2)) || (x === w - 2 && (y === 1 || y === h - 2))));
      img.set(x0 + x, y0 + y, ...(edge ? ink : paper));
    }
  // tail
  const tx = Math.round(tipX) - 2;
  const rows = [[0, 5], [1, 3], [2, 1]];
  for (const [dy, len] of rows) {
    for (let i = 0; i < len; i++) img.set(tx + dy + i, y0 + h - 1 + dy, ...paper);
    img.set(tx + dy - 1, y0 + h - 1 + dy, ...ink);
    img.set(tx + dy + len, y0 + h - 1 + dy, ...ink);
  }
  img.set(tx + 2, y0 + h + 2, ...ink);
  drawText(img, text, x0 + 5, y0 + 4, ink);
}
