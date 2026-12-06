// City and animal review images, drawn only from assets/ through the runtime reference logic:
//   art-renders/animals-sheet.png     every animal, variant, direction and frame, labelled, 4x, with a villager
//   art-renders/city-pieces.png       every city building and piece, labelled, 4x, next to a villager, the hut and the town hall
//   art-renders/city-pieces-1x.png    the same at 1x
//   art-renders/city-scene.png        a lively town corner drawn by the reference logic
//   art-renders/city-scene-detail.png 2x crop of its busiest part
// usage: node review-city.mjs [--assets <dir>] [--out <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img } from './lib/img.mjs';
import { drawText, textWidth } from './lib/font.mjs';
import { composeFrame, withTool } from './runtime/compose.mjs';
import { terrainOps } from './runtime/terrain.mjs';
import { connectorPiece, gatePiece, bridgePieces } from './runtime/town.mjs';
import { animalFrame, animalShadow, stripFrame } from './runtime/animals.mjs';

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
const INK = [40, 32, 38, 255], BG = [226, 218, 200];
const villager = (preset = 'villager', anim = 'idle', dir = 's', frame = 0, tool) => {
  let look = M.presets[preset].look;
  if (tool) look = withTool(M, look, anim, tool);
  return toImg(composeFrame(M, look, anim, dir, frame, loadImg));
};
const book = img(M.characters.props.book.file);
const reader = (preset, dir, pose) => { const v = villager(preset, 'sit', dir, pose); v.draw(book, pose * 64, M.characters.directions.indexOf(dir) * 64, 64, 64, 0, 0); return v; };
const grassTile = img(M.terrain.sheet).crop(32, 32, 32, 32);
const waterTile = img(M.terrain.sheet).crop(32, 352, 32, 32);
const tileBg = (dst, x, y, w, h, tile = grassTile) => { for (let ty = 0; ty < h; ty += 32) for (let tx = 0; tx < w; tx += 32) dst.draw(tile, 0, 0, Math.min(32, w - tx), Math.min(32, h - ty), x + tx, y + ty); };
const label = (dst, text, x, y) => { dst.fillRect(x - 1, y - 1, textWidth(text) + 2, 9, ...BG, 255); drawText(dst, text, x, y, INK); };

// ---------- 1. animals sheet ----------
{
  const vil = villager('farmer', 'idle', 'w', 0);
  const blocks = [];
  for (const [id, a] of Object.entries(M.animals)) for (const vid of Object.keys(a.variants)) blocks.push({ id, a, vid });
  const gapX = 6, colW = (a) => a.frameSize[0] + gapX;
  const W = Math.max(...blocks.map(({ a }) => 60 + a.columns * colW(a) + 50));
  const H = blocks.reduce((s, { a }) => s + 35 + 4 * (a.frameSize[1] + 4), 0) + 10;
  const sheet = new Img(W, H).fill(...BG);
  let y = 6;
  for (const { id, a, vid } of blocks) {
    label(sheet, `${id} - ${vid}   (${a.frameSize[0]}x${a.frameSize[1]} frames, anchor ${a.anchor})`, 6, y);
    y += 11;
    // animation names over their columns
    // animation names over their first column, alternating between two lines so they never collide
    Object.entries(a.animations).forEach(([an, def], i) => label(sheet, `${an} (${def.columns.length})`, 60 + def.columns[0] * colW(a), y + (i % 2) * 9));
    y += 20;
    a.directions.forEach((dir, row) => {
      const ry = y + row * (a.frameSize[1] + 4);
      label(sheet, { n: 'north', w: 'west', s: 'south', e: 'east' }[dir], 6, ry + a.frameSize[1] / 2 - 3);
      for (const [an, def] of Object.entries(a.animations)) def.columns.forEach((c, k) => {
        const x = 60 + c * colW(a);
        const swim = an === 'swim' || an === 'dabble';
        tileBg(sheet, x, ry, a.frameSize[0], a.frameSize[1], swim ? waterTile : grassTile);
        if (!swim) { const sh = animalShadow(a, dir); sheet.draw(img(sh.file), sh.sx, sh.sy, sh.w, sh.h, x, ry); }
        const f = animalFrame(a, an, dir, k * def.frameMs, vid);
        sheet.draw(img(f.file), f.sx, f.sy, f.w, f.h, x, ry);
      });
    });
    // a villager for scale, feet on the animal's ground line of the south row
    const sy = y + 2 * (a.frameSize[1] + 4) + a.anchor[1];
    const vx = 60 + a.columns * colW(a) + 4;
    tileBg(sheet, vx, sy - 56, 40, 60);
    sheet.draw(vil, 12, 0, 40, 64, vx, sy - 61);
    y += 4 * (a.frameSize[1] + 4) + 4;
  }
  sheet.scale(4).save(path.join(OUT, 'animals-sheet.png'));
}

// ---------- 2. city pieces ----------
{
  const cells = [];
  const add = (labelText, w, h, paint) => cells.push({ label: labelText, w, h, paint });
  const vil = villager();
  const sprite = (id, opts = {}) => {
    const e = entry(id);
    const s = img(e.file);
    const fw = e.frameSize ? e.frameSize[0] : s.w, fh = e.frameSize ? e.frameSize[1] : s.h;
    const w = Math.max(fw + 46, textWidth(id) + 4), h = Math.max(fh, 64) + 10;
    add(opts.label || id, w, h, (dst, x, y) => {
      tileBg(dst, x, y, w, h, opts.water ? waterTile : grassTile);
      const base = y + h - 6;
      const left = x + 2 + Math.max(0, 16 - e.anchor[0]);
      dst.draw(s, opts.frame ? opts.frame * fw : 0, 0, fw, fh, left, base - e.anchor[1]);
      dst.drawAll(vil, x + w - 50, base - 61);
    });
  };
  for (const id of ['hut', 'town_hall', 'stone_keep', 'tavern', 'shop', 'townhouse', 'workshop', 'watchtower', 'quarry']) sprite(id);
  for (let k = 0; k < 3; k++) sprite('fountain', { frame: k, label: `fountain frame ${k}` });
  for (const id of ['statue', 'bench', 'signpost', 'hay_bale', 'cart', 'wagon']) sprite(id);
  sprite('rowboat', { water: true });
  // the open book over seated villagers, every direction, poses 1 and 2
  add('book over sit pose 1 (ground) and 2 (bench): n w s e', 4 * 2 * 40 + 8, 74, (dst, x, y) => {
    tileBg(dst, x, y, 4 * 2 * 40 + 8, 74);
    ['n', 'w', 's', 'e'].forEach((d, i) => [1, 2].forEach((pose, j) => {
      const bx = x + (i * 2 + j) * 40;
      if (pose === 2) { const b = entry('bench'); dst.drawAll(img(b.file), bx + 4, y + 66 - b.anchor[1]); }
      dst.draw(reader('villager', d, pose), 12, 0, 40, 64, bx, y + 2 + (pose === 2 ? 4 : 0));
    }));
  });
  const W = 1300;
  let x = 6, y = 6, lineH = 0;
  const placed = [];
  for (const c of cells) {
    if (x + c.w > W) { x = 6; y += lineH + 16; lineH = 0; }
    placed.push({ c, x, y });
    x += c.w + 8; lineH = Math.max(lineH, c.h);
  }
  const sheet = new Img(W, y + lineH + 18).fill(...BG);
  for (const { c, x: px, y: py } of placed) { c.paint(sheet, px, py); label(sheet, c.label, px, py + c.h + 3); }
  sheet.scale(4).save(path.join(OUT, 'city-pieces.png'));
  sheet.save(path.join(OUT, 'city-pieces-1x.png'));
}

// ---------- 3. city scene ----------
{
  const W = 46, H = 32, T = 32;
  const ground = Array.from({ length: H }, () => Array(W).fill('grass'));
  const depth = Array.from({ length: H }, () => Array(W).fill(0));
  const kind = Array.from({ length: H }, () => Array(W).fill(null));
  const setK = (x, y, k) => { if (x >= 0 && y >= 0 && x < W && y < H) kind[y][x] = k; };
  const fillG = (x0, y0, x1, y1, g) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) ground[y][x] = g; };
  // river down the east side, opening into a pond in the south-east
  for (let y = 0; y < H; y++) for (const x of [36, 37]) depth[y][x] = 1;
  for (let y = 21; y <= 30; y++) for (let x = 32; x <= 44; x++) {
    const d = ((x - 38.5) / 6) ** 2 + ((y - 25.5) / 4.2) ** 2;
    if (d <= 1) depth[y][x] = d < 0.45 ? 2 : 1;
  }
  // the keep's rise (stony ground) and quarry, north-west
  fillG(3, 1, 15, 8, 'dirt'); fillG(4, 2, 11, 7, 'stone');
  // main road east-west on row 17; plaza; lane up to the keep; lane to the pen
  for (let x = 0; x < W; x++) ground[17][x] = 'road';
  fillG(13, 12, 23, 16, 'road');
  for (let y = 7; y <= 17; y++) ground[y][8] = 'road';
  for (let y = 17; y <= 20; y++) ground[y][27] = 'road';
  const bridges = new Set(['36,17', '37,17']);
  // farm: tilled field with crops, fenced, south-west
  const crops = [];
  fillG(2, 22, 8, 27, 'tilled_soil');
  for (let y = 22; y <= 27; y++) for (let x = 2; x <= 8; x++) crops.push([x, y, x <= 3 ? 'crop.seedling' : x <= 5 ? 'crop.growing' : 'crop.ripe']);
  for (let x = 1; x <= 9; x++) { setK(x, 21, 'fence'); setK(x, 28, 'fence'); }
  for (let y = 21; y <= 28; y++) { setK(1, y, 'fence'); setK(9, y, 'fence'); }
  setK(9, 24, 'gate');
  // pen with sheep and a cow, south of the road
  fillG(23, 22, 31, 28, 'meadow');
  for (let x = 22; x <= 32; x++) { setK(x, 21, 'fence'); setK(x, 29, 'fence'); }
  for (let y = 21; y <= 29; y++) { setK(22, y, 'fence'); setK(32, y, 'fence'); }
  setK(27, 21, 'gate');
  // a low stone wall round the keep's rise
  for (let x = 3; x <= 12; x++) setK(x, 9, 'wall');
  setK(8, 9, 'gate');
  for (let y = 1; y <= 9; y++) setK(3, y, 'wall');
  const grid = { width: W, height: H, ground: (x, y) => ground[y][x], depth: (x, y) => depth[y][x] };
  const out = new Img(W * T, H * T).fill(0, 0, 0);
  for (const o of terrainOps(M, grid)) { const s = img(o.file); if (o.decal) out.drawAll(s, o.x, o.y); else out.draw(s, o.sx, o.sy, o.w, o.h, o.x, o.y); }
  const items = [], under = [];
  const place = (id, tx, ty, opts = {}) => {
    const e = entry(id);
    const s = img(e.file);
    const fw = e.frameSize ? e.frameSize[0] : s.w, fh = e.frameSize ? e.frameSize[1] : s.h;
    const fr = e.frames ? stripFrame(e, opts.ms || 0) : { sx: 0 };
    // a flipped vehicle keeps its footprint, so it keeps its left edge
    const lx = tx * T + 16 - e.anchor[0], y = ty * T + 32 - e.anchor[1];
    const layer = new Img(fw, fh); layer.draw(s, fr.sx, 0, fw, fh, 0, 0, { flipX: !!opts.flip });
    if (opts.layer === 'deck') out.drawAll(layer, lx, y);
    else items.push({ s: layer, x: lx, y, sort: y + e.sortY });
  };
  const isB = (x, y) => bridges.has(`${x},${y}`);
  const isW = (x, y) => x >= 0 && y >= 0 && x < W && y < H && depth[y][x] > 0;
  for (const b of bridges) { const [x, y] = b.split(',').map(Number); for (const p of bridgePieces(M.connectors.bridge_wood, isB, isW, x, y).pieces) place(p.id, x + p.dx, y + p.dy, { layer: p.layer }); }
  const kindAt = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? null : kind[y][x]);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const k = kind[y][x];
    if (k === 'wall') place(connectorPiece(M.connectors.wall_stone, kindAt, x, y), x, y);
    else if (k === 'fence') place(connectorPiece(M.connectors.fence_wood, kindAt, x, y), x, y);
    else if (k === 'gate') place(gatePiece(M.connectors.gate_wood, kindAt, x, y), x, y);
  }
  for (const [x, y, id] of crops) place(id, x, y);
  // buildings
  place('stone_keep', 5, 6);
  place('quarry', 12, 5);
  place('tavern', 14, 11);
  place('shop', 19, 11);
  place('townhouse', 25, 16); place('townhouse', 28, 16);
  place('workshop', 31, 16);
  place('watchtower', 39, 16);
  place('hut', 11, 26);
  place('townhouse', 2, 16);
  place('well', 23, 14);
  // plaza and street furniture
  place('fountain', 17, 15, { ms: 0 });
  place('statue', 21, 13);
  place('bench', 15, 13); place('bench', 14, 16);
  place('signpost', 9, 16); place('signpost', 35, 18);
  for (const [x, y] of [[13, 12], [12, 16], [24, 12], [24, 18], [6, 16], [34, 16], [41, 18]]) place('lamp_post', x, y);
  for (const [x, y] of [[10, 22], [10, 23], [11, 22]]) place('hay_bale', x, y);
  place('cart', 4, 17); place('wagon', 42, 17, { flip: true });
  place('rowboat', 39, 23);
  place('barrels', 18, 18);
  // trees, with shadows
  for (const [id, x, y] of [['tree.round_a', 1, 12], ['tree.round_b', 26, 6], ['tree.pine', 33, 4], ['tree.pine_tall', 42, 3], ['tree.round_a', 43, 12], ['tree.tall', 19, 4], ['tree.round_b', 12, 30], ['tree.pine', 0, 30], ['tree.round_a', 33, 30], ['tree.round_b', 44, 30]]) {
    const sh = M.features['shadow.tree'];
    out.drawAll(img(sh.file), x * T + 16 - sh.anchor[0], y * T + 36 - sh.anchor[1]);
    place(id, x, y);
  }
  for (const [id, x, y] of [['bush.berry', 30, 12], ['flowers.1', 22, 9], ['flowers.3', 12, 14], ['flowers.0', 27, 13], ['rock.medium_grey', 14, 7], ['rock.small', 15, 4], ['plant.reeds', 35, 22], ['plant.lily_pad', 41, 27], ['plant.cattail', 34, 27]]) place(id, x, y);
  // animals (ground point = tile centre bottom unless given in pixels)
  const animal = (id, variant, anim, dir, frame, px, py) => {
    const a = M.animals[id];
    const left = px - a.anchor[0], top = py - a.anchor[1];
    if (anim !== 'swim' && anim !== 'dabble') { const sh = animalShadow(a, dir); const s = new Img(sh.w, sh.h); s.draw(img(sh.file), sh.sx, sh.sy, sh.w, sh.h, 0, 0); under.push({ s, x: left, y: top }); }
    const f = animalFrame(a, anim, dir, frame * a.animations[anim].frameMs, variant);
    const s = new Img(f.w, f.h); s.draw(img(f.file), f.sx, f.sy, f.w, f.h, 0, 0);
    items.push({ s, x: left, y: top, sort: py });
  };
  const at = (tx, ty, ox = 0, oy = 0) => [tx * T + 16 + ox, ty * T + 28 + oy];
  animal('sheep', 'cream', 'graze', 'w', 0, ...at(24, 24, 4));
  animal('sheep', 'cream', 'idle', 's', 1, ...at(26, 25));
  animal('sheep', 'dark', 'walk', 'e', 1, ...at(24, 27, 6));
  animal('sheep', 'cream', 'graze', 'e', 0, ...at(28, 27, -8));
  animal('cow', 'holstein', 'graze', 'e', 0, ...at(30, 24));
  animal('cow', 'brown', 'idle', 'w', 0, ...at(29, 27, 4, 2));
  animal('chicken', 'white', 'graze', 'w', 0, ...at(12, 24));
  animal('chicken', 'brown', 'walk', 'e', 2, ...at(13, 23, 6));
  animal('chicken', 'white', 'idle', 's', 0, ...at(11, 25, 10, -6));
  animal('chicken', 'brown', 'graze', 'e', 0, ...at(7, 26, 8));
  animal('dog', 'collie', 'walk', 'e', 1, ...at(20, 17, 4));
  animal('dog', 'brown', 'graze', 'w', 0, ...at(41, 19));
  animal('cat', 'ginger', 'graze', 's', 0, ...at(16, 17, 6));
  animal('cat', 'black', 'walk', 'w', 2, ...at(29, 17));
  animal('duck', 'mallard', 'swim', 'w', 0, ...at(37, 26, -4));
  animal('duck', 'white', 'swim', 'e', 1, ...at(40, 28));
  animal('duck', 'mallard', 'dabble', 'e', 0, ...at(36, 21, 6));
  animal('duck', 'white', 'graze', 's', 0, ...at(33, 21, 4));
  // villagers doing things that make sense where they are
  const vill = (preset, anim, dir, frame, tx, ty, tool, ox = 0, oy = 0) => {
    const f = villager(preset, anim, dir, frame, tool);
    const off = (f.w - 64) / 2;
    items.push({ s: f, x: tx * T + 16 - 32 - off + ox, y: ty * T + 30 - 61 - off + oy, sort: ty * T + 30 + oy });
  };
  const readerAt = (preset, dir, pose, tx, ty, ox = 0, oy = 0) => items.push({ s: reader(preset, dir, pose), x: tx * T + 16 - 32 + ox, y: ty * T + 30 - 61 + oy, sort: ty * T + 31 + Math.max(0, oy) });
  // a villager on a bench: sit pose 2, seat 6px lower than a standing villager's frame, drawn after the bench
  const onBench = (preset, tx, ty, withBook) => { const s = withBook ? reader(preset, 's', 2) : villager(preset, 'sit', 's', 2); items.push({ s, x: tx * T + 16 - 32, y: ty * T + 30 - 61 + 6, sort: ty * T + 32 }); };
  vill('blacksmith', 'tool_axe', 'n', 3, 12, 6, 'tool.pickaxe');      // mining at the quarry
  readerAt('professor', 's', 1, 1, 13, 4);                             // reading under a tree
  onBench('wizard', 14, 16, true);                                     // reading on a bench
  onBench('farmer', 15, 13, false);                                    // resting on a bench
  vill('pirate', 'tool_rod', 'e', 7, 32, 25, 'tool.fishing_rod');     // fishing from the bank
  vill('chef', 'watering', 'n', 3, 23, 15);                            // drawing water at the well
  vill('explorer', 'emote', 'n', 1, 20, 14);                           // admiring the statue
  vill('villager', 'emote', 'n', 0, 20, 12);                           // browsing the shop window
  vill('knight', 'walk', 'e', 2, 36, 17);                              // crossing the bridge
  vill('admiral', 'walk', 'w', 5, 7, 17, undefined, 10);
  vill('festive_elf', 'idle', 's', 0, 26, 20);                         // at the pen gate
  vill('farmer', 'watering', 'w', 4, 6, 24, 'tool.watering_can');      // watering crops
  vill('royalty', 'walk', 's', 3, 8, 12);                              // down from the keep
  vill('villager', 'tool_hammer', 'n', 2, 32, 17, 'tool.hammer');      // at the workshop
  vill('viking', 'idle', 'e', 0, 34, 22);                              // watching the water
  for (const u of under) out.drawAll(u.s, u.x, u.y);
  items.sort((a, b) => a.sort - b.sort);
  for (const it of items) out.drawAll(it.s, it.x, it.y);
  out.save(path.join(OUT, 'city-scene.png'));
  out.crop(10 * T, 8 * T, 24 * T, 13 * T).scale(2).save(path.join(OUT, 'city-scene-detail.png'));
}
console.log(`city review images written to ${OUT}`);
