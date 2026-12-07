// Town review images, drawn only from assets/ through the runtime reference logic:
//   art-renders/town-pieces.png       every new piece, labelled, next to a villager, 4x
//   art-renders/town-scene.png        a small town drawn by the reference logic
//   art-renders/town-scene-detail.png 2x crop of its busiest part
//   art-renders/custom-art-kit.png    master palette and worked examples
// usage: node review-town.mjs [--assets <dir>] [--out <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img } from './lib/img.mjs';
import { drawText, textWidth } from './lib/font.mjs';
import { composeFrame, withTool } from './runtime/compose.mjs';
import { terrainOps } from './runtime/terrain.mjs';
import { connectorPiece, gatePiece, bridgePieces, constructionPiece } from './runtime/town.mjs';
import { gridToRgba } from './runtime/pixelgrid.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const ASSETS = path.resolve(arg('--assets', path.join(here, '..', '..', 'assets')));
const OUT = path.resolve(arg('--out', path.join(here, '..', '..', 'art-renders')));
fs.mkdirSync(OUT, { recursive: true });
const M = JSON.parse(fs.readFileSync(path.join(ASSETS, 'manifest.json'), 'utf8'));
const cache = new Map();
const img = (rel) => { if (!cache.has(rel)) cache.set(rel, Img.load(path.join(ASSETS, rel))); return cache.get(rel); };
const loadImg = (rel) => { const i = img(rel); return { width: i.w, height: i.h, data: i.data }; };
const toImg = (f) => new Img(f.width, f.height, Buffer.from(f.data));
const entry = (id) => M.features[id] || M.buildings[id] || M.props[id] || (() => { throw new Error(`no sprite ${id}`); })();
const INK = [40, 32, 38, 255];
const villager = (preset = 'villager', anim = 'idle', dir = 's', frame = 0, tool) => {
  let look = M.presets[preset].look;
  if (tool !== undefined) look = tool ? withTool(M, look, anim, tool) : look;
  return toImg(composeFrame(M, look, anim, dir, frame, loadImg));
};
// grass background tile from the terrain sheet (grass fill)
const grassTile = img(M.terrain.sheet).crop(32, 32, 32, 32);

// ---------- 1. town pieces ----------
{
  const groups = [];
  const add = (label, ids, opts = {}) => groups.push({ label, ids, ...opts });
  add('road (ground set)', [], { terrainDemo: 'road' });
  add('tilled_soil (ground set)', [], { terrainDemo: 'tilled_soil' });
  for (const [k, c] of Object.entries(M.connectors)) {
    if (k === 'bridge_wood') continue;
    if (k === 'construction') for (const st of c.stages) add(`construction_site: ${st}`, Object.values(c.pieces[st]), { masks: true });
    else add(`${c.kind}: ${k}`, Object.values(c.pieces), { masks: c.kind !== 'gate' });
  }
  add('construction_site: materials pile', ['construction.pile']);
  const br = M.connectors.bridge_wood.pieces;
  add('bridge east-west over a one-tile stream: end_w, mid, end_e (deck and front layers)', [], { bridgeDemo: 'ew' });
  add('bridge north-south over a one-tile stream: end_n, mid, end_s', [], { bridgeDemo: 'ns' });
  add('crops: seedling, growing, ripe', ['crop.seedling', 'crop.growing', 'crop.ripe']);
  add('trees: round sapling, young, mature, then pine sapling, young, mature', ['tree.round_sapling', 'tree.round_young', 'tree.round_a', 'tree.pine_sapling', 'tree.pine_young', 'tree.pine']);
  add('buildings', ['hut', 'storehouse', 'well', 'market_stall', 'lamp_post']);
  add('town_hall', ['town_hall']);
  const vil = villager();
  const sheetW = 1180;
  const rows = [];
  let y = 4;
  const draws = [];
  for (const g of groups) {
    let x = 6, rowH = 0;
    const items = g.ids.length ? g.ids : [null];
    const cells = [];
    for (const id of items) {
      let w, h, paint;
      if (g.terrainDemo) {
        w = 6 * 32; h = 4 * 32;
        paint = (dst, ox, oy) => {
          const grid = { width: 6, height: 4, ground: (cx, cy) => ((cx >= 1 && cx <= 4 && cy >= 1 && cy <= 2) || (g.terrainDemo === 'road' && cx === 2) ? g.terrainDemo : cx === 5 && cy === 3 ? 'dirt' : 'grass'), depth: () => 0 };
          for (const o of terrainOps(M, grid)) { const s = img(o.file); const tmp = new Img(1, 1); void tmp; if (o.decal) dst.drawAll(s, ox + o.x, oy + o.y); else dst.draw(s, o.sx, o.sy, o.w, o.h, ox + o.x, oy + o.y); }
        };
      } else if (g.bridgeDemo) {
        const wet = g.bridgeDemo === 'ew' ? (cx, cy) => cx === 2 : (cx, cy) => cy === 2;
        const isB = (cx, cy) => (g.bridgeDemo === 'ew' ? cx === 2 && cy === 2 : cx === 2 && cy === 2);
        w = 5 * 32; h = 5 * 32;
        paint = (dst, ox, oy) => {
          const grid = { width: 5, height: 5, ground: () => 'grass', depth: (cx, cy) => (wet(cx, cy) ? 1 : 0) };
          for (const o of terrainOps(M, grid)) if (!o.decal) dst.draw(img(o.file), o.sx, o.sy, o.w, o.h, ox + o.x, oy + o.y);
          const { pieces } = bridgePieces(M.connectors.bridge_wood, isB, wet, 2, 2);
          const put = (p) => { const e = entry(p.id); dst.drawAll(img(e.file), ox + (2 + p.dx) * 32 + 16 - e.anchor[0], oy + (2 + p.dy) * 32 + 32 - e.anchor[1]); };
          pieces.filter((p) => p.layer === 'deck').forEach(put);
          const v = villager('villager', 'walk', g.bridgeDemo === 'ew' ? 'e' : 's', 2);
          dst.drawAll(v, ox + 2 * 32 + 16 - 32, oy + 2 * 32 + 30 - 61);
          pieces.filter((p) => p.layer === 'front').forEach(put);
        };
      } else {
        const e = entry(id);
        const s = img(e.file);
        w = Math.max(Math.max(s.w, 32) + 40, textWidth(id) + 4); h = Math.max(s.h, 64) + 12 + Math.max(0, s.h - e.anchor[1]);
        paint = (dst, ox, oy) => {
          for (let ty = 0; ty < Math.ceil(h / 32); ty++) for (let tx = 0; tx < Math.ceil(w / 32); tx++) dst.draw(grassTile, 0, 0, Math.min(32, w - tx * 32), Math.min(32, h - ty * 32), ox + tx * 32, oy + ty * 32);
          const base = oy + h - 6 - Math.max(0, s.h - e.anchor[1]);
          dst.drawAll(s, ox + 2 + Math.max(0, 16 - e.anchor[0]), base - e.anchor[1]);
          dst.drawAll(vil, ox + w - 46, base - 61);
        };
      }
      const label = id ? id.replace(/^(construction\.\w+|wall|fence)\./, (m) => m).replace('construction.nearly_done.', 'mask ').replace('construction.frame.', 'mask ').replace('construction.staked.', 'mask ').replace(/^(wall|fence)\.(\d+)$/, 'mask $2') : '';
      cells.push({ w, h, paint, label });
    }
    let lineH = 0;
    draws.push({ text: g.label, x: 6, y: y + 2 });
    y += 12;
    for (const c of cells) {
      if (x + c.w > sheetW) { x = 6; y += lineH + 14; lineH = 0; }
      draws.push({ cell: c, x, y });
      x += c.w + 6;
      lineH = Math.max(lineH, c.h);
    }
    y += lineH + 16;
    void rowH; void rows;
  }
  const sheet = new Img(sheetW, y).fill(226, 218, 200);
  for (const d of draws) if (d.cell) d.cell.paint(sheet, d.x, d.y);
  for (const d of draws) {
    if (d.text) { sheet.fillRect(d.x - 2, d.y - 2, textWidth(d.text) + 4, 11, 226, 218, 200, 255); drawText(sheet, d.text, d.x, d.y, INK); }
    else if (d.cell.label) { sheet.fillRect(d.x, d.y + d.cell.h, d.cell.w, 10, 226, 218, 200, 255); drawText(sheet, d.cell.label, d.x, d.y + d.cell.h + 2, [70, 56, 62, 255]); }
  }
  sheet.scale(4).save(path.join(OUT, 'town-pieces.png'));
  sheet.save(path.join(OUT, 'town-pieces-1x.png'));
}

// ---------- 2. town scene ----------
{
  const W = 44, H = 30, T = 32;
  const ground = Array.from({ length: H }, () => Array(W).fill('grass'));
  const depth = Array.from({ length: H }, () => Array(W).fill(0));
  const kind = Array.from({ length: H }, () => Array(W).fill(null));
  const extra = []; // sprite placements
  const set = (x, y, k) => { if (x >= 0 && y >= 0 && x < W && y < H) kind[y][x] = k; };
  const fillG = (x0, y0, x1, y1, g) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) ground[y][x] = g; };
  // stream: from the north edge down column 14-15 bend, then east along row 21 to the east edge
  const water = [];
  for (let y = 0; y <= 20; y++) water.push([y < 9 ? 14 : 15, y]);
  water.push([14, 9]);
  for (let x = 15; x < W; x++) water.push([x, 21]);
  water.push([15, 21]);
  for (const [x, y] of water) depth[y][x] = 1;
  // a pond west of the bend, fed by the stream
  for (let y = 22; y <= 26; y++) for (let x = 8; x <= 15; x++) if (((x - 11.5) / 4) ** 2 + ((y - 24) / 2.6) ** 2 <= 1) depth[y][x] = (((x - 11.5) / 2) ** 2 + ((y - 24) / 1.3) ** 2 <= 1) ? 2 : 1;
  for (let y = 21; y <= 22; y++) depth[y][14] = 1;
  // roads: an east-west main street crossing the stream (east-west bridge), a north-south road
  // crossing the eastern branch (north-south bridge), and a lane up to the town hall
  for (let x = 0; x < W; x++) ground[11][x] = 'road';
  for (let y = 11; y < H; y++) ground[y][27] = 'road';
  for (let y = 5; y <= 11; y++) ground[y][22] = 'road';
  for (let x = 4; x <= 9; x++) ground[16][x] = 'road';
  for (let y = 11; y <= 16; y++) ground[y][4] = 'road';
  const bridges = new Set(['15,11', '27,21']);
  // walled farm with a gate (south-west), tilled field inside
  const fx0 = 2, fy0 = 17, fx1 = 10, fy1 = 21;
  for (let x = fx0; x <= fx1; x++) { set(x, fy0, 'wall'); set(x, fy1, 'wall'); }
  for (let y = fy0; y <= fy1; y++) { set(fx0, y, 'wall'); set(fx1, y, 'wall'); }
  set(4, fy0, 'gate');
  fillG(fx0 + 1, fy0 + 1, fx1 - 1, fy1 - 1, 'tilled_soil');
  const crops = [];
  for (let y = fy0 + 1; y <= fy1 - 1; y++) for (let x = fx0 + 1; x <= fx1 - 1; x++) crops.push([x, y, x <= 4 ? 'crop.seedling' : x <= 6 ? 'crop.growing' : 'crop.ripe']);
  // a fenced paddock with a gate in its west side (north-south gate)
  for (let x = 31; x <= 37; x++) { set(x, 14, 'fence'); set(x, 18, 'fence'); }
  for (let y = 14; y <= 18; y++) { set(31, y, 'fence'); set(37, y, 'fence'); }
  set(31, 16, 'gate');
  fillG(32, 15, 36, 17, 'meadow');
  // construction site (3x2, frame up) and a small one being staked out
  const sites = [{ x0: 17, y0: 13, w: 3, h: 2, stage: 'frame' }, { x0: 29, y0: 23, w: 2, h: 2, stage: 'nearly_done' }, { x0: 22, y0: 24, w: 1, h: 1, stage: 'staked' }];
  for (const s of sites) for (let y = s.y0; y < s.y0 + s.h; y++) for (let x = s.x0; x < s.x0 + s.w; x++) set(x, y, `site:${sites.indexOf(s)}`);
  fillG(16, 12, 21, 15, 'dirt');
  const grid = { width: W, height: H, ground: (x, y) => ground[y][x], depth: (x, y) => depth[y][x] };
  const out = new Img(W * T, H * T).fill(0, 0, 0);
  for (const o of terrainOps(M, grid)) { const s = img(o.file); if (o.decal) out.drawAll(s, o.x, o.y); else out.draw(s, o.sx, o.sy, o.w, o.h, o.x, o.y); }
  const items = [];
  const place = (id, tx, ty, layer) => {
    const e = entry(id);
    const x = tx * T + 16 - e.anchor[0], y = ty * T + 32 - e.anchor[1];
    const sprite = img(e.file);
    const first = e.frameSize ? sprite.crop(0, 0, ...e.frameSize) : sprite;
    if (layer === 'deck') out.drawAll(first, x, y);
    else items.push({ s: first, x, y, sort: y + e.sortY });
  };
  // bridges
  const isB = (x, y) => bridges.has(`${x},${y}`);
  const isW = (x, y) => x >= 0 && y >= 0 && x < W && y < H && depth[y][x] > 0;
  for (const b of bridges) { const [x, y] = b.split(',').map(Number); for (const p of bridgePieces(M.connectors.bridge_wood, isB, isW, x, y).pieces) place(p.id, x + p.dx, y + p.dy, p.layer); }
  // walls, fences, gates, construction
  const kindAt = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? null : kind[y][x]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = kind[y][x];
    if (!k) continue;
    if (k === 'wall') place(connectorPiece(M.connectors.wall_stone, kindAt, x, y), x, y);
    else if (k === 'fence') place(connectorPiece(M.connectors.fence_wood, kindAt, x, y), x, y);
    else if (k === 'gate') place(gatePiece(M.connectors.gate_wood, kindAt, x, y), x, y);
    else if (k.startsWith('site:')) { const s = sites[Number(k.slice(5))]; place(constructionPiece(M.connectors.construction, s.stage, (a, b) => kindAt(a, b) === k, x, y), x, y); }
  }
  place('construction.pile', 20, 14);
  for (const [x, y, id] of crops) place(id, x, y);
  // buildings and props
  place('town_hall', 20, 8); // footprint x 20-23, y 6-8
  place('hut', 3, 9); place('hut', 7, 9); place('hut', 34, 9);
  place('house.brick_small', 39, 9);
  place('storehouse', 29, 9);
  place('well', 25, 13);
  place('market_stall', 23, 14);
  place('market_stall', 11, 13);
  for (const [x, y] of [[13, 10], [17, 10], [26, 10], [33, 12], [27, 19], [6, 12]]) place('lamp_post', x, y);
  // trees: wild mature ones, and a planted row growing up
  for (const [id, x, y] of [['tree.round_a', 1, 3], ['tree.pine', 4, 2], ['tree.round_b', 9, 4], ['tree.pine_tall', 41, 3], ['tree.round_a', 37, 25], ['tree.tall', 42, 26], ['tree.pine', 2, 27],
    ['tree.round_sapling', 34, 27], ['tree.round_young', 36, 28], ['tree.pine_sapling', 40, 23], ['tree.pine_young', 41, 24]]) {
    const sh = M.features['shadow.tree'];
    if (/round_a|round_b|tall|pine$|pine_tall/.test(id) && !/young|sapling/.test(id)) out.drawAll(img(sh.file), x * T + 16 - sh.anchor[0], y * T + 36 - sh.anchor[1]);
    place(id, x, y);
  }
  for (const [id, x, y] of [['bush.berry', 12, 6], ['flowers.1', 18, 9], ['flowers.3', 25, 9], ['rock.medium', 39, 14], ['plant.reeds', 13, 23], ['plant.lily_pad', 11, 24], ['barrel', 32, 10], ['crate', 28, 11], ['sawhorse', 18, 15], ['dam.row.lone', 40, 21]]) place(id, x, y);
  // villagers
  const vill = (preset, anim, dir, frame, tx, ty, tool) => {
    const f = villager(preset, anim, dir, frame, tool);
    const off = (f.w - 64) / 2;
    items.push({ s: f, x: tx * T + 16 - 32 - off, y: ty * T + 30 - 61 - off, sort: ty * T + 30 });
  };
  vill('knight', 'walk', 'e', 2, 15, 11);           // on the east-west bridge
  vill('farmer', 'walk', 's', 3, 27, 21);           // on the north-south bridge
  vill('chef', 'watering', 'e', 3, 4, 19, null);    // sowing (no tool)
  vill('villager', 'tool_axe', 'w', 2, 8, 19, null); // harvesting (no tool)
  vill('blacksmith', 'tool_hammer', 'e', 2, 16, 14, 'tool.hammer'); // building
  vill('professor', 'idle', 's', 0, 22, 10);
  vill('pirate', 'walk', 'w', 5, 9, 11);
  vill('explorer', 'idle', 'w', 0, 24, 15);
  vill('admiral', 'walk', 'n', 2, 22, 7);
  vill('wizard', 'tool_rod', 'e', 6, 13, 21, 'tool.fishing_rod');
  items.sort((a, b) => a.sort - b.sort);
  for (const it of items) out.drawAll(it.s, it.x, it.y);
  out.save(path.join(OUT, 'town-scene.png'));
  out.crop(8 * T, 4 * T, 20 * T, 13 * T).scale(2).save(path.join(OUT, 'town-scene-detail.png'));
}

// ---------- 3. custom-art kit ----------
{
  const pal = M.customArt.palette;
  const sw = 14;
  const lines = pal.order.map((name) => ({ name, r: pal.ramps[name] }));
  const exs = Object.values(M.customArt.examples);
  const exW = exs.reduce((s, e) => s + Math.max(e.size[0], textWidth(e.name)) + 16, 0);
  const W = Math.max(90 + 6 * (sw + 18), exW) + 20;
  const H = lines.length * (sw + 2) + 30 + Math.max(...exs.map((e) => e.size[1])) + 40;
  const k = new Img(W, H).fill(226, 218, 200);
  drawText(k, 'master palette: ramp, then colours dark to light with their palette index', 4, 4, INK);
  lines.forEach(({ name, r }, i) => {
    const y = 16 + i * (sw + 2);
    drawText(k, name, 4, y + 3, INK);
    r.colours.forEach((c, j) => { k.fillRect(80 + j * (sw + 18), y, sw, sw, ...[1, 3, 5].map((o) => parseInt(c.slice(o, o + 2), 16)), 255); drawText(k, String(r.indices[j]), 80 + j * (sw + 18) + sw + 2, y + 3, [90, 80, 84, 255]); });
  });
  let x = 8;
  const y0 = 16 + lines.length * (sw + 2) + 14;
  drawText(k, 'worked examples, drawn from their palette-index grids', 4, y0 - 10, INK);
  for (const e of exs) {
    const grid = JSON.parse(fs.readFileSync(path.join(ASSETS, e.grid), 'utf8'));
    const px = gridToRgba(grid, pal);
    const base = y0 + Math.max(...exs.map((q) => q.size[1]));
    for (let ty = 0; ty * 32 < e.size[1]; ty++) for (let tx = 0; tx * 32 < e.size[0]; tx++) k.draw(grassTile, 0, 0, 32, 32, x + tx * 32, base - (ty + 1) * 32);
    k.drawAll(toImg(px), x, base - e.size[1]);
    drawText(k, e.name, x, base + 4, INK);
    x += Math.max(e.size[0], textWidth(e.name)) + 16;
  }
  k.scale(3).save(path.join(OUT, 'custom-art-kit.png'));
}
console.log(`town review images written to ${OUT}`);
void textWidth;
