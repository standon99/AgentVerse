// Bridge alignment review, drawn only from assets/ through the runtime reference logic:
//   art-renders/bridge-alignment.png  a road crossing a stream on the bridge, east-west and
//     north-south, over 1, 2 and 3 tiles of water, with a villager on the bridge, at 4x.
//     The small magenta ticks in the margins mark the road tile band (rows or columns).
// usage: node review-bridge.mjs [--assets <dir>] [--out <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img } from './lib/img.mjs';
import { drawText } from './lib/font.mjs';
import { composeFrame } from './runtime/compose.mjs';
import { renderBridgeCase } from './bridge-case.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const ASSETS = path.resolve(arg('--assets', path.join(here, '..', '..', 'assets')));
const OUT = path.resolve(arg('--out', path.join(here, '..', '..', 'art-renders')));
fs.mkdirSync(OUT, { recursive: true });
const M = JSON.parse(fs.readFileSync(path.join(ASSETS, 'manifest.json'), 'utf8'));
const cache = new Map();
const img = (rel) => { if (!cache.has(rel)) cache.set(rel, Img.load(path.join(ASSETS, rel))); return cache.get(rel); };
const loadImg = (rel) => { const i = img(rel); return { width: i.w, height: i.h, data: i.data }; };
const villager = (dir) => { const f = composeFrame(M, M.presets.villager.look, 'walk', dir, 2, loadImg); return new Img(f.width, f.height, Buffer.from(f.data)); };

const K = 4, T = 32, BG = [30, 34, 40], INK = [235, 235, 235], MARK = [255, 0, 255];
const panels = [];
for (const o of ['ew', 'ns']) for (const n of [1, 2, 3]) {
  const r = renderBridgeCase(M, img, o, n, { villager: villager(o === 'ew' ? 'e' : 's') });
  // crop to two road tiles each side of the water and the three tiles across the road
  const view = o === 'ew' ? r.canvas.crop(T, T, (4 + n) * T, 3 * T) : r.canvas.crop(T, T, 3 * T, (4 + n) * T);
  const big = view.scale(K);
  const [b0, b1] = r.roadBand.map((v) => (v - T) * K);
  for (let i = 0; i < 6; i++) {
    if (o === 'ew') for (const y of [b0, b1 - 1]) for (const x of [i, big.w - 1 - i]) big.set(x, y, ...MARK);
    else for (const x of [b0, b1 - 1]) for (const y of [i, big.h - 1 - i]) big.set(x, y, ...MARK);
  }
  panels.push({ o, n, big });
}
const ewP = panels.filter((p) => p.o === 'ew'), nsP = panels.filter((p) => p.o === 'ns');
const GAP = 24, LBL = 14;
const ewW = Math.max(...ewP.map((p) => p.big.w)), ewH = ewP.reduce((s, p) => s + p.big.h + LBL + GAP, 0);
const nsW = nsP.reduce((s, p) => s + p.big.w + GAP, 0), nsH = Math.max(...nsP.map((p) => p.big.h)) + LBL + GAP;
const sheet = new Img(ewW + GAP * 2 + nsW, Math.max(ewH, nsH) + 20).fill(...BG);
let y = 10;
for (const p of ewP) { drawText(sheet, `east-west bridge, ${p.n} tile${p.n > 1 ? 's' : ''} of water`, 10, y, INK); sheet.drawAll(p.big, 10, y + LBL); y += p.big.h + LBL + GAP; }
let x = ewW + GAP * 2;
for (const p of nsP) { drawText(sheet, `north-south, ${p.n} tile${p.n > 1 ? 's' : ''}`, x, 10, INK); sheet.drawAll(p.big, x, 10 + LBL); x += p.big.w + GAP; }
sheet.save(path.join(OUT, 'bridge-alignment.png'));
console.log('wrote', path.join(OUT, 'bridge-alignment.png'), sheet.w, 'x', sheet.h);
