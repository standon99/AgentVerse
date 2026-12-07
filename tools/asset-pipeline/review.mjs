// Review images drawn only from assets/ (manifest + PNGs) through the runtime
// reference logic, to prove the manifest is enough for a renderer.
// usage: node review.mjs [--assets <dir>] [--out <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img } from './lib/img.mjs';
import { drawText, textWidth } from './lib/font.mjs';
import { composeFrame, withTool } from './runtime/compose.mjs';
import { terrainOps } from './runtime/terrain.mjs';
import { cellHash } from './runtime/autotile.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const ASSETS = path.resolve(arg('--assets', path.join(here, '..', '..', 'assets')));
const OUT = path.resolve(arg('--out', path.join(here, '..', '..', 'art-renders')));
fs.mkdirSync(OUT, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(path.join(ASSETS, 'manifest.json'), 'utf8'));
const cache = new Map();
const loadImg = (rel) => {
  if (!cache.has(rel)) {
    const im = Img.load(path.join(ASSETS, rel));
    cache.set(rel, { width: im.w, height: im.h, data: im.data, img: im });
  }
  return cache.get(rel);
};
const toImg = (f) => new Img(f.width, f.height, Buffer.from(f.data));
const INK = [40, 32, 38, 255];

// ---------- 1. villagers ----------
{
  const ids = Object.keys(manifest.presets);
  const cols = 8, cw = 60, ch = 86, k = 4;
  const sheet = new Img(cols * cw, Math.ceil(ids.length / cols) * ch).fill(222, 214, 196);
  ids.forEach((id, i) => {
    const p = manifest.presets[id];
    const f = toImg(composeFrame(manifest, p.look, 'idle', 's', 0, loadImg));
    const x = (i % cols) * cw, y = Math.floor(i / cols) * ch;
    sheet.draw(f, 2, 0, 60, 64, x, y);
    const name = p.name + (p.convincing === 'partial' ? '*' : '');
    const words = name.split(' ');
    let line = '', ly = y + 66;
    const lines = [];
    for (const w of words) { const t = line ? `${line} ${w}` : w; if (textWidth(t) > cw - 2 && line) { lines.push(line); line = w; } else line = t; }
    lines.push(line);
    for (const l of lines) { drawText(sheet, l, x + Math.round((cw - textWidth(l)) / 2), ly, INK); ly += 8; }
  });
  sheet.scale(k).save(path.join(OUT, 'pipeline-villagers.png'));
}

// ---------- 2. animations ----------
{
  const presetId = 'farmer';
  const look = manifest.presets[presetId].look;
  const rows = [];
  for (const [name, a] of Object.entries(manifest.characters.animations)) {
    const tools = a.tool || name === 'watering' ? Object.entries(manifest.parts).filter(([, p]) => p.actions?.includes(name)).map(([id]) => id) : [null];
    const dirs = a.tool || name === 'watering' ? ['s', 'e'] : ['s'];
    if (name === 'walk') dirs.push('n', 'w', 'e');
    for (const tool of tools) for (const d of dirs) rows.push({ name, a, tool, d });
  }
  const k = 2, labelW = 150;
  const width = labelW + Math.max(...rows.map((r) => r.a.frames.length * r.a.frameSize)) * 1;
  const height = rows.reduce((s, r) => s + r.a.frameSize + 4, 4);
  const sheet = new Img(width, height).fill(222, 214, 196);
  let y = 4;
  for (const r of rows) {
    const lk = r.tool ? withTool(manifest, look, r.name, r.tool) : look;
    drawText(sheet, `${r.name} ${r.d}`, 4, y + 4, INK);
    if (r.tool) drawText(sheet, r.tool.replace('tool.', ''), 4, y + 14, [90, 70, 80, 255]);
    drawText(sheet, `${r.a.frames.length} frames`, 4, y + 24, [90, 70, 80, 255]);
    r.a.frames.forEach((_, i) => {
      const f = toImg(composeFrame(manifest, lk, r.name, r.d, i, loadImg));
      const x = labelW + i * r.a.frameSize;
      sheet.fillRect(x, y, r.a.frameSize - 1, r.a.frameSize - 1, (i % 2) ? 210 : 230, 202, 184);
      sheet.drawAll(f, x, y);
      drawText(sheet, String(i), x + 2, y + 2, [120, 100, 110, 255]);
    });
    y += r.a.frameSize + 4;
  }
  drawText(sheet, `preset: ${manifest.presets[presetId].name}`, 4, height - 10, INK);
  sheet.scale(k).save(path.join(OUT, 'pipeline-animations.png'));
}

// ---------- 3. terrain ----------
{
  const W = 44, H = 30, T = 32;
  const ground = Array.from({ length: H }, () => Array(W).fill('grass'));
  const depth = Array.from({ length: H }, () => Array(W).fill(0));
  const disc = (cx, cy, rx, ry, fn) => { for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) fn(x, y); };
  const line = (pts, r, fn) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
      const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * 4;
      for (let s = 0; s <= n; s++) {
        const cx = x0 + (x1 - x0) * s / n, cy = y0 + (y1 - y0) * s / n;
        for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++)
          if (x >= 0 && y >= 0 && x < W && y < H && (x - cx) ** 2 + (y - cy) ** 2 <= r * r) fn(x, y);
      }
    }
  };
  disc(6, 5, 5, 3.5, (x, y) => { ground[y][x] = 'meadow'; });
  disc(38, 5, 4, 3, (x, y) => { ground[y][x] = 'stone'; });
  disc(16, 24, 9, 5, (x, y) => { ground[y][x] = 'sand'; });
  disc(38, 25, 4, 3, (x, y) => { ground[y][x] = 'dirt'; });
  // dirt path: west edge -> east edge, with a branch north
  line([[0, 14], [8, 14], [12, 12], [22, 12], [30, 13], [43, 12]], 0.9, (x, y) => { ground[y][x] = 'dirt'; });
  line([[24, 12], [24, 5], [27, 1], [27, 0]], 0.8, (x, y) => { ground[y][x] = 'dirt'; });
  // stream from the north, forks: one arm to a pond, one east
  const wet = (x, y) => { depth[y][x] = Math.max(depth[y][x], 1); };
  line([[17, 0], [16, 4], [18, 8], [17, 11], [16, 15]], 1.1, wet);
  line([[16, 15], [13, 19], [14, 21]], 1.1, wet);
  line([[17, 15], [24, 17], [31, 20], [37, 19], [43, 21]], 1.0, wet);
  disc(13, 23, 6, 4, wet);
  disc(13, 23, 3.5, 2.2, (x, y) => { depth[y][x] = 2; });
  const grid = { width: W, height: H, ground: (x, y) => ground[y][x], depth: (x, y) => depth[y][x] };
  const img = new Img(W * T, H * T).fill(0, 0, 0);
  for (const o of terrainOps(manifest, grid)) {
    const src = loadImg(o.file).img;
    if (o.decal) img.drawAll(src, o.x, o.y);
    else img.draw(src, o.sx, o.sy, o.w, o.h, o.x, o.y);
  }
  // world objects, y-sorted
  const items = [];
  const footprints = [];
  const place = (entry, tx, ty) => {
    const ax = entry.anchor[0], ay = entry.anchor[1];
    const x = tx * T + 16 - ax, y = ty * T + 32 - ay;
    if (entry.file) {
      const sprite = loadImg(entry.file).img;
      items.push({ img: entry.frameSize ? sprite.crop(0, 0, ...entry.frameSize) : sprite, x, y, sort: y + entry.sortY });
    }
    for (const [dx, dy] of entry.footprint || []) footprints.push([tx + dx, ty + dy]);
    return { x, y };
  };
  const F = manifest.features, B = manifest.buildings, P = manifest.props;
  place(B['house.brick_large'], 5, 11);
  place(B['house.brick_small'], 33, 11);
  // trees by growth stage and kind, along the north
  const treeRow = ['tree.sapling', 'tree.sapling_leafy', 'tree.young_cypress', 'tree.young_pine', 'tree.round_a', 'tree.round_b', 'tree.tall', 'tree.pine', 'tree.pine_tall', 'tree.bare', 'tree.stump'];
  const shadow = F['shadow.tree'];
  treeRow.forEach((id, i) => {
    const tx = i < 4 ? 9 + i * 2 : i < 9 ? 22 + (i - 4) * 3 - (i > 6 ? 0 : 0) : 12 + i;
    const pos = i < 4 ? [tx, 8] : i < 9 ? [[28, 4], [31, 8], [29, 9], [21, 7], [21, 3]][i - 4] : [[2, 21], [4, 25]][i - 9];
    if (F[id].kind === 'tree') { const sx = pos[0] * T + 16 - shadow.anchor[0], sy = pos[1] * T + 32 - shadow.anchor[1] + 4; img.drawAll(loadImg(shadow.file).img, sx, sy); }
    place(F[id], ...pos);
  });
  // rocks, bushes, flowers, plants
  [['rock.boulder', 36, 4], ['rock.large', 39, 6], ['rock.medium', 41, 4], ['rock.small', 35, 7], ['rock.large_grey', 40, 8], ['rock.medium_grey', 37, 8], ['rock.pebbles', 38, 2], ['rock.pebbles_grey', 41, 2],
    ['bush.round', 2, 9], ['bush.berry', 3, 3], ['bush.bare', 5, 2], ['plant.fern', 9, 4], ['plant.tall_grass', 11, 6],
    ['flowers.0', 4, 6], ['flowers.1', 6, 7], ['flowers.2', 7, 4], ['flowers.3', 2, 6], ['flowers.4', 8, 7], ['flowers.5', 10, 2],
    ['plant.reeds', 19, 9], ['plant.reeds', 15, 13], ['plant.cattail', 10, 21], ['plant.lily_pad', 12, 25], ['plant.lily_pad_small', 15, 21], ['plant.lily_pad', 17, 23],
  ].forEach(([id, x, y]) => place(F[id], x, y));
  // dam on the east arm (the sim's dam is walkable)
  place(F['dam.row.lone'], 33, 20); place(F['dam.row.lone'], 33, 21);
  // work yard props
  [['lamp_post', 21, 10], ['barrel', 39, 15], ['barrels', 41, 15], ['crate', 40, 17], ['sawhorse', 28, 15], ['lumber_stack', 26, 15], ['plank', 28, 16],
    ['workbench_carpentry', 31, 16], ['workbench_smith', 26, 9], ['anvil', 28, 9]].forEach(([id, x, y]) => place(P[id], x, y));
  // fences: a horizontal run and a vertical run
  [['fence.h_left', 1, 17], ['fence.h_middle', 2, 17], ['fence.h_middle', 3, 17], ['fence.h_right', 4, 17], ['fence.v_top', 6, 16], ['fence.v_middle', 6, 17], ['fence.v_middle', 6, 18], ['fence.v_bottom', 6, 19], ['fence.post', 8, 17]]
    .forEach(([id, x, y]) => place(P[id], x, y));
  // bridge over the stream where the path crosses it (path row 12, stream around x 17)
  const bridge = P.bridge_ew;
  const bx = 17 * T + 16 - bridge.anchor[0], by = 13 * T + 32 - bridge.anchor[1] - 6;
  img.drawAll(loadImg(bridge.layers.back).img, bx, by);
  // villagers: one on the bridge, a fisher at the pond, a woodcutter, a miner
  const villager = (preset, anim, dir, frame, tx, ty, tool) => {
    const look = tool ? withTool(manifest, manifest.presets[preset].look, anim, tool) : manifest.presets[preset].look;
    const f = toImg(composeFrame(manifest, look, anim, dir, frame, loadImg));
    const off = (f.w - 64) / 2;
    const x = tx * T + 16 - 32 - off, y = ty * T + 32 - 62 - off;
    items.push({ img: f, x, y, sort: ty * T + 30 });
  };
  villager('night_hero', 'walk', 'e', 2, 17, 12);
  villager('pirate', 'tool_rod', 'w', 6, 20, 22, 'tool.fishing_rod');
  villager('viking', 'tool_axe', 'w', 2, 30, 5, 'tool.axe');
  villager('blacksmith', 'tool_axe', 'e', 2, 34, 6, 'tool.pickaxe');
  villager('knight', 'idle', 's', 0, 10, 13);
  villager('chef', 'watering', 'e', 3, 3, 8, 'tool.watering_can');
  villager('farmer', 'tool_hammer', 'e', 2, 27, 16, 'tool.hammer');
  items.sort((a, b) => a.sort - b.sort);
  for (const it of items) img.drawAll(it.img || loadImg(it.file).img, it.x, it.y);
  img.drawAll(loadImg(bridge.layers.front).img, bx, by);
  // spring effect on the pond, and footprint outlines (debug)
  const rip = manifest.effects.water_ripple;
  img.draw(loadImg(rip.file).img, rip.frameSize[0], 0, rip.frameSize[0], rip.frameSize[1], 13 * T, 22 * T);
  for (const [x, y] of footprints) {
    for (let i = 0; i < T; i++) {
      img.blendPx(x * T + i, y * T, 255, 40, 40, 150); img.blendPx(x * T + i, y * T + T - 1, 255, 40, 40, 150);
      img.blendPx(x * T, y * T + i, 255, 40, 40, 150); img.blendPx(x * T + T - 1, y * T + i, 255, 40, 40, 150);
    }
  }
  void cellHash;
  img.save(path.join(OUT, 'pipeline-terrain.png'));
  img.scale(2).crop(0, 0, 2048, 1200).save(path.join(OUT, 'pipeline-terrain-detail.png'));
}
// ---------- 4. narrow shapes ----------
// Everything the simulation can make that a wide review map would not show: one-cell streams in
// every direction and on the diagonal, a one-cell pond, a pond with a deep middle, lone cells and
// one-wide strips of each ground inside the others, sand on a stony shore, and a stream running
// from grass into sand. Narrow water must read as water and nothing may be a hard square.
{
  const W = 26, H = 19, T = 32;
  const ground = Array.from({ length: H }, () => Array(W).fill('grass'));
  const depth = Array.from({ length: H }, () => Array(W).fill(0));
  const wet = (x, y, d = 1) => { depth[y][x] = d; };
  for (let y = 1; y <= 16; y++) wet(1, y);
  for (let x = 4; x <= 13; x++) wet(x, 3);
  for (let i = 0; i <= 6; i++) wet(4 + i, 5 + i);
  for (let i = 0; i <= 4; i++) { wet(13 + i, 5 + i); wet(14 + i, 5 + i); }
  wet(21, 2);
  for (let y = 4; y <= 6; y++) for (let x = 20; x <= 22; x++) wet(x, y);
  wet(21, 5, 2);
  ground[12][4] = 'sand'; for (let x = 6; x <= 10; x++) ground[12][x] = 'sand';
  ground[14][4] = 'dirt'; for (let x = 6; x <= 10; x++) ground[14][x] = 'dirt';
  ground[16][4] = 'stone'; for (let x = 6; x <= 10; x++) ground[16][x] = 'meadow';
  for (let y = 10; y <= 17; y++) for (let x = 18; x <= 25; x++) ground[y][x] = 'sand';
  ground[13][21] = 'grass'; for (let y = 11; y <= 14; y++) ground[y][19] = 'grass';
  ground[12][23] = 'dirt';
  for (let y = 10; y <= 13; y++) for (let x = 3; x <= 8; x++) if (y !== 12) ground[y][x] = 'dirt';
  ground[11][5] = 'sand';
  for (let x = 12; x <= 25; x++) wet(x, 17);
  const grid = { width: W, height: H, ground: (x, y) => ground[y][x], depth: (x, y) => depth[y][x] };
  const img = new Img(W * T, H * T).fill(0, 0, 0);
  for (const o of terrainOps(manifest, grid)) {
    const src = loadImg(o.file).img;
    if (o.decal) img.drawAll(src, o.x, o.y);
    else img.draw(src, o.sx, o.sy, o.w, o.h, o.x, o.y);
  }
  img.scale(2).save(path.join(OUT, 'pipeline-terrain-narrow.png'));
}

console.log(`review images written to ${OUT}`);
