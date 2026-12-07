// City pieces: shop, tavern, townhouse, workshop, watchtower, stone keep (buildings) and
// fountain, statue, bench, signpost, hay bale, cart, wagon, rowboat (props).
//
// Same rules as lib/build-town.mjs: every piece is assembled from LPC Revised art (walls,
// roofs, doors, windows, awnings, signs, objects) where it exists, and drawn in code (with the
// measured palette and LPC textures, one-pixel dark outline) only for what does not. Each
// piece's credits list every source it uses and say what was changed.
//
// Placement follows the existing buildings: the image's left edge is the footprint's left edge,
// `anchor` = [16, row of the footprint's front edge], `footprint` relative to the front-left
// (origin) tile, `door` in pixels and `entrance` tiles in front of the door.
import fs from 'node:fs';
import path from 'node:path';
import { Img, load } from './img.mjs';
import { gableRoof } from './roofs.mjs';
import { chimneySmoke, flutter } from './building-animations.mjs';
import { makeRevisedCredit } from './build-world.mjs';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';
import { cropTrim, trim, hcat, vcat, texFill, outlineOutside, outlineInside, downsampleMode, recolourByLuminance, hexRgb, lum, colourCounts } from './pixel.mjs';

const T = 32;

export function buildCity(revRoot, outDir, files, palette, ext = {}) {
  const root = path.resolve(revRoot);
  const credit = makeRevisedCredit(root);
  const src = (rel) => load(path.join(root, rel));
  const pal = (ramp, step) => { const r = palette.ramps[ramp]; return hexRgb(r.colours[step < 0 ? r.count + step : Math.min(step, r.count - 1)]); };
  const OUTLINE = pal('outline', 0);
  const smoke = chimneySmoke(outDir, files, pal);
  const smokeAt = (x, y) => ({ ...smoke, offset: [x + smoke.offset[0], y + smoke.offset[1]] });
  const project = (what) => ({ ...PROJECT_CREDIT, sources: [`drawn in code: tools/asset-pipeline/lib/build-city.mjs (${what})`] });
  const derived = (rel, entry, change) => { const c = credit(rel, entry); return { ...c, notes: `${c.notes} / modified for Agent Village: ${change}` }; };
  const asIs = (rel, entry, what) => { const c = credit(rel, entry); return { ...c, notes: `${c.notes} / used as it is: ${what}` }; };

  // The Liberated Palette (the LPC palette): darkened or recoloured pixels snap back onto it.
  const LP = JSON.parse(fs.readFileSync(path.join(root, '_ Palette', 'palette.json'), 'utf8')).map((c) => [c.r, c.g, c.b].map((v) => Math.round(v * 255)));
  const snap = ([r, g, b]) => { let best = LP[0], bd = 1e9; for (const p of LP) { const d = (p[0] - r) ** 2 * 0.3 + (p[1] - g) ** 2 * 0.59 + (p[2] - b) ** 2 * 0.11; if (d < bd) { bd = d; best = p; } } return best; };
  const snapCache = new Map();
  const snapC = (c) => { const k = c.join(','); if (!snapCache.has(k)) snapCache.set(k, snap(c)); return snapCache.get(k); };
  // one shade darker (shadowed faces): scale and snap to the palette
  const darken = (img, f = 0.78) => img.clone().mapColors((c) => snapC(c.map((v) => Math.round(v * f))));
  const lighten = (img, f = 1.18) => img.clone().mapColors((c) => snapC(c.map((v) => Math.min(255, Math.round(v * f + 6)))));
  // shift every colour k steps along the source's own colours sorted by brightness (k > 0 lighter)
  const rampShift = (img, k, ref = img) => {
    const cols = colourCounts([{ img: ref }]).map((c) => c.rgb).sort((a, b) => lum(a) - lum(b));
    const near = (c) => { let bi = 0, bd = 1e9; cols.forEach((q, i) => { const d = Math.abs(q[0] - c[0]) + Math.abs(q[1] - c[1]) + Math.abs(q[2] - c[2]); if (d < bd) { bd = d; bi = i; } }); return bi; };
    return img.clone().mapColors((c) => cols[Math.max(0, Math.min(cols.length - 1, near(c) + k))]);
  };
  const darkestOf = (img) => colourCounts([{ img }]).map((c) => c.rgb).sort((a, b) => lum(a) - lum(b))[0];

  const buildings = {}, props = {};
  const save = (img, rel, credits, kind, origin) => {
    if (img.isEmpty(0, 0, img.w, img.h)) throw new Error(`${rel}: empty image`);
    img.save(path.join(outDir, rel));
    files[rel] = { kind, origin, credits };
    return rel;
  };
  const building = (id, img, credits, origin, meta) => {
    const file = save(img, `world/city/${id}.png`, credits, 'building', origin);
    buildings[id] = { file, size: [img.w, img.h], origin, ...meta };
  };
  const prop = (id, img, credits, origin, meta) => {
    const file = save(img, `world/city/${id}.png`, credits, 'prop', origin);
    props[id] = { file, size: [img.w, img.h], origin, ...meta };
  };
  const rectFoot = (w, h) => { const out = []; for (let y = 0; y > -h; y--) for (let x = 0; x < w; x++) out.push([x, y]); return out; };

  // ---------- shared source art ----------
  const JAGGED = 'Structure/Walls/Jagged Stone Walls.png';
  const jagged = src(JAGGED);
  const stonePanel = (col, row) => jagged.crop(col * 96, row * 96, 96, 96);
  const greyStone = stonePanel(0, 1); // blue-grey jagged stone
  const stoneFace = greyStone.crop(0, 8, 96, 80);
  const stoneBand = greyStone.crop(0, 88, 96, 8); // the lighter foot course
  const stoneCap = greyStone.crop(0, 0, 96, 8);
  const WALLS = 'Structure/Walls/Brick Wall Block Edging.png';
  const walls = src(WALLS);
  const brickPanel = (col, row) => walls.crop(col * 96, row * 96, 96, 96);
  const coping = jagged.crop(96, 0, 32, 32); // the low walls' cap (same as wall_stone)
  const flagTex = lighten(greyStone.crop(0, 8, 96, 40), 1.3); // walkway paving seen from above, in full light
  const capTex = lighten(coping, 1.2);
  const DOOR12 = 'Structure/Doors/32x48px Doors/12 Panel Door A.png';
  const doors12 = src(DOOR12);
  const door12 = (row, right = false) => doors12.crop(right ? 672 : 224, row * 96 + 16, 32, 48); // closed door; row 0..7
  const ARCHED = 'Structure/Doors/64x64px Arched Doors/Arched Double Doors A.png';
  const archedSmall = (() => { const d = cropTrim(src(ARCHED), 0, 32, 64, 64).img; const s = trim(downsampleMode(d, 2)).img; outlineInside(s, darkestOf(d)); return s; })();
  const WIN = 'Structure/Windows/Stone Windows A.png';
  const stoneWin = src(WIN);
  const smallArchWin = (lit) => { const w = vcat(stoneWin.crop(lit ? 64 : 32, 0, 32, 34), stoneWin.crop(lit ? 64 : 32, 100, 32, 28)); const s = trim(downsampleMode(w, 2)).img; outlineInside(s, darkestOf(w)); return s; };
  const HOUSE_A = 'Structure/Structures/Brick House A.png', HOUSE_B = 'Structure/Structures/Brick House B.png';
  const winA = src(HOUSE_A).crop(116, 129, 24, 28); // casement in its own frame, without the stone surround // white-framed casement, from Brick House A
  const winB = cropTrim(src(HOUSE_B), 48, 130, 33, 42).img; // tall mullioned window, from Brick House B
  const winGable = cropTrim(src(HOUSE_B), 81, 75, 32, 28).img; // small gable window
  const SIGN_BG = 'Structure/Signs/Sign Backgrounds A.png', SIGN_IC = 'Structure/Signs/Sign Icons A.png';
  const signBg = src(SIGN_BG), signIc = src(SIGN_IC);
  const sign = (bgCol, bgRow, icCol, icRow) => { const b = signBg.crop(bgCol * 32 + 4, bgRow * 32 + 4, 24, 24); const ic = cropTrim(signIc, icCol * 32, icRow * 32, 32, 32).img; b.drawAll(ic, Math.floor((24 - ic.w) / 2), Math.floor((24 - ic.h) / 2)); return b; };
  const ROOF = 'Structure/Roofing/Gable Shingle Roof A.png';
  const gable = src(ROOF);
  const FENCE = 'Structure/Fences/Plain Fence A.png';
  const fence = src(FENCE);
  const postPlain = fence.crop(139, 96, 10, 32);
  const BORDER = 'Structure/Wall Borders/Textured Wood Border.png';
  const border = src(BORDER);
  const beamV = border.crop(1, 8, 6, 80); // a dark timber, upright
  const beamH = (() => { const b = new Img(96, 6); for (let x = 0; x < 96; x++) for (let y = 0; y < 6; y++) { const p = beamV.get(y, x % 80); b.set(x, y, p[0], p[1], p[2], p[3]); } return b; })();
  const PLASTER = 'Structure/Walls/Grainy Plain Wall.png';
  const plaster = src(PLASTER).crop(0, 104, 96, 80);
  const BRIDGE = 'Structure/Bridges/Wood Bridge A - No Rails.png';
  const planks = src(BRIDGE).crop(0, 34, 96, 60); // horizontal planks
  const planksLight = src(BRIDGE).crop(0, 130, 96, 60);
  const AWN = 'Structure/Windows/Window Awnings A.png';
  const awnings = src(AWN);

  // A block seen from the south: top surface (depth px) above a front face (height px).
  // x0..x1 inclusive; frontY = image row of the face's foot.
  const block = (img, x0, x1, frontY, height, depth, face, top, opts = {}) => {
    const faceTop = frontY - height;
    texFill(img, top, (x, y) => x >= x0 && x <= x1 && y >= faceTop - depth && y < faceTop, opts.tox ?? 0, opts.toy ?? 0);
    texFill(img, face, (x, y) => x >= x0 && x <= x1 && y >= faceTop && y < frontY, opts.fox ?? 0, opts.foy ?? (frontY % face.h));
    if (opts.band) texFill(img, opts.band, (x, y) => x >= x0 && x <= x1 && y >= frontY - opts.band.h && y < frontY, 0, frontY - opts.band.h);
    const dark = opts.edge || darkestOf(face);
    for (let x = x0; x <= x1; x++) { img.set(x, faceTop, ...dark, 255); if (depth > 2) img.set(x, faceTop - depth, ...dark, 255); } // edges of the top
    if (!opts.open) for (let y = faceTop - depth; y < frontY; y++) { img.set(x0, y, ...dark, 255); img.set(x1, y, ...dark, 255); } // side edges
    // right-hand edge of the face a step darker (light from the upper left)
    const shade = darken(img.crop(x1 - 1, faceTop, 2, height), 0.82);
    img.drawAll(shade, x1 - 1, faceTop);
  };
  // A row of merlons standing on a line: each merlon is a small block.
  const merlons = (img, x0, x1, baseY, face, top, { w = 6, gap = 4, h = 7, d = 4 } = {}) => {
    const n = Math.max(1, Math.floor((x1 - x0 + 1 + gap) / (w + gap)));
    const used = n * w + (n - 1) * gap;
    let x = x0 + Math.floor((x1 - x0 + 1 - used) / 2);
    for (let k = 0; k < n; k++, x += w + gap) {
      block(img, x, x + w - 1, baseY, h, d, face, top);
      for (let y = baseY - h - d; y < baseY; y++) { img.set(x - 1, y, ...OUTLINE, 255); img.set(x + w, y, ...OUTLINE, 255); }
      for (let xx = x - 1; xx <= x + w; xx++) img.set(xx, baseY - h - d - 1, ...OUTLINE, 255);
    }
  };
  const slit = (img, x, y, h = 8) => { for (let k = 0; k < h; k++) { img.set(x, y + k, ...pal('outline', 1), 255); img.set(x + 1, y + k, ...pal('outline', 0), 255); } img.set(x, y + h, ...pal('stone', 4), 255); img.set(x + 1, y + h, ...pal('stone', 4), 255); };
  // a banner hanging from a rod: cloth ramp, gold edge and emblem, swallowtail
  const banner = (img, id, bx, by, w, h) => {
    const cloth = new Img(w, h);
    for (let x = -1; x <= w; x++) { img.set(bx + x, by - 1, ...pal('wood', 1), 255); img.set(bx + x, by - 2, ...OUTLINE, 255); }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const notch = y >= h - 6 && Math.abs(x - (w - 1) / 2) < (y - (h - 7));
      if (notch) continue;
      const edge = x === 0 || x === w - 1;
      const c = edge || y === 2 ? pal('highlight', 1) : pal('cloth_warm', x < w / 3 ? 3 : x > (2 * w) / 3 ? 1 : 2);
      cloth.set(x, y, ...c, 255);
    }
    // emblem: a small gold diamond
    const cx = Math.floor(w / 2) - 1, cy = Math.floor(h / 2) - 3;
    for (let y = -3; y <= 3; y++) for (let x = -3; x <= 3; x++) if (Math.abs(x) + Math.abs(y) <= 3) cloth.set(cx + x, cy + y, ...(Math.abs(x) + Math.abs(y) === 3 ? pal('wood', 2) : pal('sand', 0)), 255);
    return flutter(outDir, files, id, cloth, bx, by + 1, true, OUTLINE);
  };
  const flagPole = (img, id, x, topY, baseY, ramp) => {
    for (let y = topY; y < baseY; y++) { img.set(x, y, ...pal('wood', 3), 255); img.set(x + 1, y, ...pal('wood', 1), 255); }
    img.set(x, topY - 1, ...pal('sand', 0), 255); img.set(x + 1, topY - 1, ...pal('sand', 1), 255);
    const cloth = new Img(15, 9);
    for (let y = 0; y < cloth.h; y++) {
      const len = 14 - Math.abs(y - 4) * 2 + (y % 3 === 1 ? 1 : 0);
      cloth.fillRect(0, y, len, 1, ...pal(ramp, y < 3 ? 3 : y > 6 ? 1 : 2), 255);
    }
    return flutter(outDir, files, id, cloth, x + 2, topY + 1, false, OUTLINE);
  };

  // ======================= stone keep, 4x4: the showpiece =======================
  const LIGHTS = 'Objects/Wall Items/Lighting, Wall.png';
  const torch = cropTrim(src(LIGHTS), 64, 32, 32, 32).img; // lit wall torch (first flame frame)
  // a stone arch with the downscaled arched doors in it; returns nothing, draws at (gx, footY)
  const gateArch = (img, cx, footY, doorsImg) => {
    const g = doorsImg, gx = Math.round(cx - g.w / 2), gy = footY - g.h;
    const ringR = g.w / 2 + 3, top = gy + g.w / 2, c = gx + g.w / 2 - 0.5;
    for (let y = gy - 4; y < footY; y++) for (let x = Math.floor(c - ringR); x <= Math.ceil(c + ringR); x++) {
      const dx = x - c;
      const inArch = y >= top ? Math.abs(dx) <= ringR : dx * dx + (y - top) ** 2 <= ringR * ringR;
      if (!inArch) continue;
      const k = Math.floor(Math.atan2(y - top, dx) * 3.2);
      img.set(x, y, ...(y >= top ? pal('stone', (Math.floor((y - top) / 5) & 1) ? 3 : 4) : pal('stone', k & 1 ? 3 : 4)), 255);
      const r2 = dx * dx + (y - top) ** 2;
      if ((y < top && r2 > (ringR - 1) ** 2) || (y >= top && Math.abs(dx) > ringR - 1)) img.set(x, y, ...pal('outline', 1), 255);
    }
    img.drawAll(g, gx, gy);
    img.fillRect(Math.round(c) - 1, gy - 5, 3, 4, ...pal('stone', 4), 255);
    img.set(Math.round(c) - 1, gy - 5, ...pal('highlight', 0), 255);
    return { gx, gy, w: g.w };
  };
  {
    const W = 128, Hh = 234, F = Hh; // footprint front edge = bottom row
    const img = new Img(W, Hh);
    const donjonFace = darken(stoneFace, 0.86);
    // donjon (inner keep) behind the curtain wall
    const dj = { x0: 20, x1: 107, front: F - 26, h: 126, d: 44 };
    const djTop = dj.front - dj.h;
    block(img, dj.x0, dj.x1, dj.front, dj.h, dj.d, donjonFace, flagTex);
    merlons(img, dj.x0 + 2, dj.x1 - 2, djTop - dj.d + 7, darken(stoneFace, 0.8), capTex, { h: 6, d: 3 }); // far parapet
    // a stair hut on the roof, with a door
    block(img, 74, 95, djTop - 14, 16, 10, donjonFace, capTex);
    img.drawAll(downsampleMode(door12(3), 2), 80, djTop - 14 - 24 + 0);
    const flag = flagPole(img, 'stone_keep_flag', 46, 10, djTop - 18, 'cloth_warm');
    merlons(img, dj.x0, dj.x1, djTop + 1, donjonFace, capTex, { h: 8, d: 4 });
    for (const x of [34, 92]) slit(img, x, djTop + 24, 10);
    for (const x of [42, 70]) img.drawAll(smallArchWin(true), x, djTop + 30);
    // corner towers, front corners
    const tw = 34, th = 106, td = 34;
    for (const x0 of [0, W - tw]) {
      block(img, x0, x0 + tw - 1, F, th, td, stoneFace, flagTex, { band: stoneBand });
      merlons(img, x0 + 2, x0 + tw - 3, F - th - td + 6, darken(stoneFace, 0.8), capTex, { w: 5, gap: 3, h: 5, d: 3 });
      merlons(img, x0, x0 + tw - 1, F - th + 1, stoneFace, capTex, { w: 6, gap: 3, h: 8, d: 4 });
      slit(img, x0 + 16, F - 52, 9);
    }
    // curtain wall with the gate between the towers
    const cw = { x0: tw, x1: W - tw - 1, h: 68, d: 14 };
    block(img, cw.x0, cw.x1, F, cw.h, cw.d, stoneFace, flagTex, { band: stoneBand });
    merlons(img, cw.x0 + 2, cw.x1 - 2, F - cw.h + 1, stoneFace, capTex, { w: 6, gap: 4, h: 8, d: 4 });
    const gate = gateArch(img, W / 2, F - 1, archedSmall);
    const leftBanner = banner(img, 'stone_keep_banner_1', 11, F - th + 14, 12, 36);
    const rightBanner = banner(img, 'stone_keep_banner_2', W - tw + 11, F - th + 14, 12, 36);
    img.drawAll(torch, gate.gx - torch.w - 5, F - 46); img.drawAll(torch, gate.gx + gate.w + 5, F - 46);
    outlineOutside(img, OUTLINE);
    building('stone_keep', img, [
      derived(JAGGED, 'Jagged Stone Walls', 'blue-grey stone cut into wall faces, foot course and paving, drawn onto keep, towers and curtain wall; shaded and lit faces snapped to the Liberated Palette'),
      derived(DOOR12, '12-Panel Door, 15-Panel Door', 'a door downscaled by half for the stair hut on the roof'),
      derived(ARCHED, 'Arched Double Doors', 'closed doors downscaled by half (most-frequent-colour filter), outline redrawn, as the gate'),
      derived(WIN, 'Stone Windows A', 'lit arched window shortened and downscaled by half'),
      asIs(LIGHTS, 'Lighting, Wall', 'one lit wall torch frame beside the gate'),
      project('keep, tower and wall shapes, merlons, arrow slits, gate arch, banner rods and flagpole'),
    ], 'derived', {
      kind: 'stone_keep', footprintSize: [4, 4], anchor: [16, F], sortY: F - 1, footprint: rectFoot(4, 4),
      animations: [flag, leftBanner, rightBanner],
      door: [W / 2, F], entrance: [[1, 1], [2, 1]], note: 'gate in the middle of the south wall; the donjon and flag reach about 3 tiles above the footprint',
    });
  }

  // ======================= shared house parts =======================
  // A brick wall w x h from a 96px Block Edging panel: quoins kept at both ends, coping on top, base below.
  const brickWall = (panel, w, h, { coping: withCoping = true, base = true } = {}) => {
    // brick field tiled from the panel's middle, the panel's own quoin stones on both edges
    const q = 14, top = withCoping ? 8 : 0, bot = base ? 16 : 0;
    const out = new Img(w, h);
    const field = panel.crop(32, 16, 32, 64);
    texFill(out, field, (x, y) => y >= top && y < h - bot);
    const edgeL = panel.crop(0, 16, q, 64), edgeR = panel.crop(96 - q, 16, q, 64);
    for (let y = top; y < h - bot; y += 64) { out.draw(edgeL, 0, 0, q, Math.min(64, h - bot - y), 0, y); out.draw(edgeR, 0, 0, q, Math.min(64, h - bot - y), w - q, y); }
    if (withCoping) { texFill(out, panel.crop(32, 0, 32, 8), (x, y) => y < 8); out.draw(panel, 0, 0, q, 8, 0, 0); out.draw(panel, 96 - q, 0, q, 8, w - q, 0); }
    if (base) { texFill(out, panel.crop(32, 80, 32, 16), (x, y) => y >= h - 16, 0, h - 16); out.draw(panel, 0, 80, q, 16, 0, h - 16); out.draw(panel, 96 - q, 80, q, 16, w - q, h - 16); }
    return out;
  };
  const brickTex = (panel) => panel.crop(16, 16, 64, 64);
  // Window glass lit from inside: dark panes become warm light (frame kept).
  // The glass is the window's darkest colour; muntins and frame are kept.
  const lit = (win) => {
    const out = win.clone();
    const glass = darkestOf(win);
    const isGlass = (x, y) => { const p = win.get(x, y); return p[3] && p[0] === glass[0] && p[1] === glass[1] && p[2] === glass[2]; };
    const warm = [hexRgb('#d19428'), hexRgb('#f3c35f'), hexRgb('#f4e48d')];
    for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
      if (!isGlass(x, y)) continue;
      out.set(x, y, ...(y === 0 || !isGlass(x, y - 1) ? warm[2] : y === out.h - 1 || !isGlass(x, y + 1) ? warm[0] : warm[1]), 255);
    }
    return out;
  };
  const woodCols = colourCounts([{ img: beamV }]).map((c) => c.rgb).sort((a, b) => lum(a) - lum(b));
  const beamC = [woodCols[0], woodCols[Math.floor(woodCols.length / 2)], woodCols[woodCols.length - 1]];
  // Timber framing over plaster between x0..x1, y0..y1 (inclusive); braces in alternate bays.
  const timber = (img, x0, x1, y0, y1, { bays = 3, braces = true, mask = () => true } = {}) => {
    texFill(img, plaster, (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && mask(x, y));
    const put = (x, y, s) => { if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && mask(x, y)) img.set(x, y, ...beamC[s], 255); };
    const vbeam = (x) => { for (let y = y0; y <= y1; y++) { put(x, y, 0); put(x + 1, y, 2); put(x + 2, y, 1); put(x + 3, y, 0); } };
    const hbeam = (y) => { for (let x = x0; x <= x1; x++) { put(x, y, 0); put(x, y + 1, 2); put(x, y + 2, 1); put(x, y + 3, 0); } };
    const xs = Array.from({ length: bays + 1 }, (_, k) => Math.round(x0 + (k * (x1 - x0 - 3)) / bays));
    for (const x of xs) vbeam(x);
    hbeam(y0); hbeam(y1 - 3);
    if (braces) xs.slice(0, -1).forEach((xa, k) => {
      const xb = xs[k + 1];
      if (k % 2) return;
      const n = xb - xa - 4;
      for (let s = 0; s <= n; s++) { const x = xa + 4 + s, y = Math.round(y1 - 4 - (s * (y1 - y0 - 8)) / n); put(x, y, 0); put(x, y - 1, 1); put(x, y - 2, 2); put(x, y - 3, 0); }
    });
  };
  const beige = brickPanel(0, 0), redBrick = brickPanel(1, 1), greyBrick = brickPanel(1, 0);
  const CHIMNEY = 'Structure/Roofing/Brick Chimney A.png';
  const chimneyRed = cropTrim(src(CHIMNEY), 128, 64, 32, 64).img;
  const BASKETS = 'Objects/Small Items/Baskets A.png', FRUIT = 'Objects/Small Items/Food/Fruit A.png';
  const basketOf = (fx, fy) => { const b = cropTrim(src(BASKETS), 0, 0, 32, 32).img; const f = cropTrim(src(FRUIT), fx * 32, fy * 32, 32, 32).img; const o = new Img(b.w, b.h + 4); o.drawAll(b, 0, 4); o.drawAll(f, Math.floor((b.w - f.w) / 2), Math.max(0, 9 - f.h + 4)); return o; };
  // hanging sign on an iron bracket: arm from the wall at (x, y) reaching `dir` (+1 east, -1 west)
  const hangingSign = (img, x, y, dir, board) => {
    const len = board.w + 2;
    for (let k = 0; k <= len; k++) { img.set(x + dir * k, y, ...pal('metal', 0), 255); img.set(x + dir * k, y + 1, ...pal('metal', 3), 255); }
    for (let k = 0; k < 6; k++) img.set(x + dir * k, y + 2 + k, ...pal('metal', 1), 255); // brace
    const bx = dir > 0 ? x + 3 : x - 3 - board.w + 1;
    for (const cx of [bx + 3, bx + board.w - 4]) { img.set(cx, y + 2, ...pal('metal', 2), 255); img.set(cx, y + 3, ...pal('metal', 2), 255); }
    img.drawAll(board, bx, y + 4);
  };

  // ======================= townhouse, 2x2: narrow, two storeys, steep red gable =======================
  {
    const w = 64, eave = 4, RW = w + 2 * eave;
    const roof = gableRoof(gable, { colour: 'red', pitch: 'steep', width: RW });
    const eaveY = Math.max(roof.bottom[eave], roof.bottom[RW - eave - 1]) + 1;
    const upperH = 40, groundH = 52;
    const F = eaveY + upperH + groundH;
    const img = new Img(RW, F);
    // gable wall under the roof, then the two storeys
    texFill(img, brickTex(redBrick), (x, y) => x >= eave && x < eave + w && y > roof.bottom[x] - 2 && y < eaveY);
    img.drawAll(brickWall(redBrick, w, upperH, { base: false }), eave, eaveY);
    img.drawAll(brickWall(redBrick, w, groundH, { coping: false }), eave, eaveY + upperH);
    for (let x = eave; x < eave + w; x++) { img.set(x, eaveY + upperH - 1, ...pal('stone', 1), 255); img.set(x, eaveY + upperH, ...pal('highlight', 0), 255); img.set(x, eaveY + upperH + 1, ...pal('stone', 3), 255); } // string course
    img.drawAll(roof.img, 0, 0);
    img.drawAll(lit(winGable), eave + Math.floor((w - winGable.w) / 2), eaveY - winGable.h - 1);
    img.drawAll(winA, eave + 2, eaveY + 7); img.drawAll(lit(winA), eave + w - winA.w - 2, eaveY + 7);
    // flower box under the lit window
    for (let x = eave + w - winA.w - 1; x < eave + w - 3; x++) { img.set(x, eaveY + 36, ...pal('wood', 2), 255); img.set(x, eaveY + 37, ...pal('wood', 1), 255); img.set(x, eaveY + 34, ...((x % 3) ? pal('foliage', 3) : pal('cloth_warm', 3)), 255); img.set(x, eaveY + 35, ...((x % 4 === 1) ? pal('cloth_warm', 2) : pal('foliage', 2)), 255); }
    img.drawAll(door12(1, true), eave + 4, F - 48);
    img.drawAll(winA, eave + w - winA.w - 2, F - 40);
    outlineOutside(img, OUTLINE);
    building('townhouse', img, [
      derived(WALLS, 'Brick Wall Block Edging', 'red panel cut to two storeys and a gable infill'),
      derived(ROOF, 'Gable Shingle Roof A', 'red steep gable cut to 72px'),
      derived(HOUSE_A, 'Brick House A', 'white casement window cut out; one copy with lit panes'),
      derived(HOUSE_B, 'Brick House B', 'small gable window cut out, panes lit'),
      derived(DOOR12, '12-Panel Door, 15-Panel Door', 'blue closed door'),
      project('string course and flower box'),
    ], 'derived', { kind: 'townhouse', footprintSize: [2, 2], anchor: [16 + eave, F], sortY: F - 1, footprint: rectFoot(2, 2), door: [eave + 20, F], entrance: [[0, 1]], note: `the roof overhangs ${eave}px on each side: the image starts ${eave}px left of the footprint` });
  }

  // ======================= tavern, 3x3: timber-framed upper floor, big gable, chimney, hanging sign =======================
  {
    const w = 96, eave = 4, RW = w + 2 * eave;
    const roof = gableRoof(gable, { colour: 'dark_brown', pitch: 'steep', width: RW });
    const eaveY = Math.max(roof.bottom[eave], roof.bottom[RW - eave - 1]) + 1;
    const upperH = 42, groundH = 54, chimH = chimneyRed.h;
    const top = chimH - 30 > 0 ? chimH - 30 : 0;
    const F = top + eaveY + upperH + groundH;
    const img = new Img(RW, F);
    const oy = top;
    // chimney behind the right slope, its foot hidden by the roof
    const chx = RW - 32;
    let roofTop = 0; while (roofTop < roof.img.h && !roof.img.get(chx + 11, roofTop)[3]) roofTop++;
    const chy = Math.max(0, oy + roofTop + 12 - chimneyRed.h);
    img.drawAll(chimneyRed, chx, chy);
    // timber-framed gable and jettied upper floor
    timber(img, eave, eave + w - 1, oy + 8, oy + eaveY + 2, { bays: 4, braces: false, mask: (x, y) => y - oy > roof.bottom[x] - 2 });
    img.drawAll(roof.img, 0, oy);
    timber(img, eave - 2, eave + w + 1, oy + eaveY, oy + eaveY + upperH - 1, { bays: 4 });
    for (const wx of [eave + 14, eave + w - 14 - winA.w]) img.drawAll(lit(winA), wx, oy + eaveY + 7);
    img.drawAll(lit(winGable), eave + Math.floor((w - winGable.w) / 2), oy + eaveY - winGable.h - 3);
    // stone ground floor
    const gy = oy + eaveY + upperH;
    img.drawAll(brickWall(beige, w, groundH, { coping: false }), eave, gy);
    for (let x = eave - 2; x <= eave + w + 1; x++) { img.set(x, gy, ...beamC[0], 255); img.set(x, gy + 1, ...darken(img.crop(x, gy + 2, 1, 1), 0.7).get(0, 0).slice(0, 3), 255); } // shadow under the jetty
    img.drawAll(door12(0), eave + 32, F - 48);
    img.drawAll(lit(winA), eave + w - winA.w - 6, gy + 12);
    hangingSign(img, eave + 30, gy + 6, -1, sign(0, 1, 3, 1));
    outlineOutside(img, OUTLINE);
    building('tavern', img, [
      derived(WALLS, 'Brick Wall Block Edging', 'beige panel as the stone ground floor'),
      derived(PLASTER, 'Grainy Plain Wall', 'cream plaster between the timbers'),
      derived(BORDER, 'Textured Wood Border', 'dark timber cut into beams and braces for the framing'),
      derived(ROOF, 'Gable Shingle Roof A', 'dark brown steep gable cut to 104px'),
      derived(CHIMNEY, 'Brick Chimney A', 'red chimney stack'),
      derived(HOUSE_A, 'Brick House A', 'white casement windows, panes lit'),
      derived(HOUSE_B, 'Brick House B', 'small gable window, panes lit'),
      derived(DOOR12, '12-Panel Door, 15-Panel Door', 'closed door'),
      derived(SIGN_BG, 'Sign Backgrounds A', 'light board'), derived(SIGN_IC, 'Sign Icons A', '"INN" lettering on the board'),
      project('timber framing layout, jetty shadow, iron sign bracket'),
    ], 'derived', { kind: 'tavern', footprintSize: [3, 3], anchor: [16 + eave, F], sortY: F - 1, footprint: rectFoot(3, 3), door: [eave + 48, F], entrance: [[1, 1]], animations: [smokeAt(chx + 9, chy)], note: `the roof overhangs ${eave}px on each side: the image starts ${eave}px left of the footprint` });
  }

  // ======================= shop, 3x2: shopfront, striped awning, sign board =======================
  {
    const w = 96, eave = 4, RW = w + 2 * eave;
    const SIDING = 'Structure/Walls/Siding, Plain.png';
    const siding = src(SIDING);
    const sideTex = siding.crop(168, 0, 144, 88), corner = siding.crop(160, 0, 8, 88), cornerR = siding.crop(312, 0, 8, 88);
    const roof = gableRoof(gable, { colour: 'blue_grey', pitch: 'shallow', width: RW });
    const roofY = 1, wallH = 58;
    const eaveY = Math.max(roof.bottom[eave], roof.bottom[RW - eave - 1]) + 1;
    const wy = roofY + eaveY, F = wy + wallH;
    const img = new Img(RW, F);
    texFill(img, sideTex, (x, y) => x >= eave && x < eave + w && y - roofY > roof.bottom[x] - 2 && y < F - 6, -eave);
    img.drawAll(corner.crop(0, 0, 8, wallH), eave, wy);
    img.drawAll(cornerR.crop(0, 0, 8, wallH), eave + w - 8, wy);
    texFill(img, stoneBand, (x, y) => x >= eave && x < eave + w && y >= F - 6, -eave); // stone sill
    // display window: the casement frame widened, panes lit, goods on the sill
    const win = (() => { const l = winA.crop(0, 0, 14, 28), m = winA.crop(12, 0, 8, 28), r = winA.crop(18, 0, 14, 28); return hcat(l, m, m, m, r); })();
    const wx = eave + 6, wyy = F - 8 - win.h;
    img.drawAll(lit(win), wx, wyy);
    const goods = [[0, 1], [3, 2], [1, 5], [5, 1]].map(([c, r]) => cropTrim(src(FRUIT), c * 32, r * 32, 32, 32).img);
    let gx = wx + 4; for (const gd of goods) { const s = gd.w > 12 ? trim(downsampleMode(gd, 2)).img : gd; img.drawAll(s, gx, wyy + win.h - 4 - s.h); gx += s.w + 2; }
    img.drawAll(door12(2, true), eave + w - 40, F - 48);
    // striped awning over the window: white and red canvas from the awning sheet, in 8px stripes
    const white = awnings.crop(66, 23, 28, 21), red = awnings.crop(258, 23, 28, 21);
    const aw = win.w + 8, awn = new Img(aw, white.h);
    for (let x = 0; x < aw; x++) { const s = (Math.floor(x / 7) % 2 ? red : white); const sx = x === 0 ? 0 : x === aw - 1 ? 27 : 2 + (x % 24); awn.draw(s, sx, 0, 1, s.h, x, 0); }
    outlineInside(awn, darkestOf(red));
    img.drawAll(awn, wx - 4, wyy - awn.h + 4);
    // A half-size board fits between the shallow slopes above the awning.
    const board = downsampleMode(sign(0, 0, 2, 0), 2);
    img.drawAll(board, (RW - board.w) / 2, wy - board.h - 3);
    img.drawAll(basketOf(5, 1), eave + 2, F - 22);
    img.drawAll(roof.img, 0, roofY);
    img.fillRect(eave, F - 1, w, 1, ...OUTLINE, 255);
    outlineOutside(img, OUTLINE);
    building('shop', img, [
      derived(SIDING, 'Siding, Plain', 'pale blue boards and corner trim as the walls'),
      derived(ROOF, 'Gable Shingle Roof A', 'blue-grey shallow gable cut to 104px'),
      derived(HOUSE_A, 'Brick House A', 'casement window widened into a display window, panes lit'),
      derived(AWN, 'Window Awnings A', 'white and red canvas cut into stripes for a striped awning'),
      derived(DOOR12, '12-Panel Door, 15-Panel Door', 'green closed door'),
      derived(SIGN_BG, 'Sign Backgrounds A', 'board downscaled by half with its icon'), derived(SIGN_IC, 'Sign Icons A', 'potion icon on the board'),
      derived(FRUIT, 'Fruit A', 'produce in the window and in a basket'), derived(BASKETS, 'Baskets', 'basket by the window'),
      derived(JAGGED, 'Jagged Stone Walls', 'stone course along the foot of the wall'),
    ], 'derived', { kind: 'shop', footprintSize: [3, 2], anchor: [16 + eave, F], sortY: F - 1, footprint: rectFoot(3, 2), door: [eave + w - 24, F], entrance: [[2, 1]], note: `the roof overhangs ${eave}px on each side: the image starts ${eave}px left of the footprint` });
  }

  // ======================= workshop, 3x2: open-fronted smithy under a roof on posts =======================
  {
    const w = 96, eave = 4, RW = w + 2 * eave;
    const roof = gableRoof(gable, { colour: 'slate', pitch: 'shallow', width: RW });
    const FORGE = 'Objects/Furniture/Smithing/Forge A.png', ANVIL = 'Objects/Furniture/Smithing/Anvils.png';
    const forgeSrc = src(FORGE);
    // The first 11 rows of the source crop contain only the old smoke.
    const chim = vcat(forgeSrc.crop(326, 11, 20, 21), forgeSrc.crop(262, 44, 20, 20));
    const postH = 76, roofY = 16, chimTop = 1, chimX = eave + 18;
    const eaveY = Math.max(roof.bottom[eave], roof.bottom[RW - eave - 1]) + 1;
    const under = roofY + eaveY;
    const F = under + postH;
    const img = new Img(RW, F);
    img.drawAll(chim, chimX, chimTop); // the left slope hides the foot of the chimney
    const backFoot = F - 34; // back wall's foot (the shed is about one tile deep inside)
    // back wall in shade, dirt floor
    texFill(img, darken(brickTex(greyBrick), 0.62), (x, y) => x >= eave + 2 && x <= eave + w - 3 && y >= under && y < backFoot);
    const GRIT = 'Structure/Floor/Gritty Dirt.png';
    texFill(img, src(GRIT).crop(0, 0, 64, 64), (x, y) => x >= eave + 2 && x <= eave + w - 3 && y >= backFoot && y < F);
    for (let x = eave + 2; x <= eave + w - 3; x++) img.set(x, backFoot, ...pal('outline', 1), 255);
    // tools on the back wall, forge at the back left, anvil and bench in front
    const FURNACE = 'Objects/Furniture/Smithing/Furnace A.png';
    const furnaceSrc = src(FURNACE);
    const furnace = furnaceSrc.crop(0, 0, 64, 64);
    furnace.drawAll(cropTrim(furnaceSrc, 64, 88, 64, 24).img, 6, 25); // burning logs in the firebox
    img.drawAll(furnace, eave + 4, F - 22 - 64);
    const tools = src('Objects/Small Items/Tools, Smithing.png');
    for (const [c, r, x] of [[1, 0, 70], [5, 0, 78], [9, 1, 86]]) { const t = cropTrim(tools, c * 32, r * 32, 32, 32).img; img.drawAll(t, eave + x - Math.floor(t.w / 2), under + 6); }

    const anvil = cropTrim(src(ANVIL), 32, 0, 32, 32).img;
    img.drawAll(anvil, eave + 46, F - anvil.h - 4);
    // Close the gable with boards and a tie beam above the open front.
    for (let x = eave; x < eave + w; x++) for (let y = roofY + roof.bottom[x] - 1; y < under; y++) {
      const boardX = (x - eave) % 6;
      img.set(x, y, ...beamC[boardX === 0 ? 0 : boardX === 1 ? 2 : 1], 255);
    }
    for (const px of [eave + 2, eave + w - 8]) img.drawAll(beamV.crop(0, 0, 6, postH), px, under);
    img.draw(beamH, 0, 1, w - 4, 4, eave + 2, under);
    img.drawAll(roof.img, 0, roofY);
    img.fillRect(eave + 2, F - 1, w - 4, 1, ...OUTLINE, 255);
    outlineOutside(img, OUTLINE);
    building('workshop', img, [
      derived(ROOF, 'Gable Shingle Roof A', 'slate shallow gable cut to 104px'),
      derived(FORGE, 'Forge', 'stone chimney stack with the static smoke cropped out'),
      derived('Objects/Furniture/Smithing/Furnace A.png', 'Furnace', 'furnace with the burning-logs insert set into its firebox'),
      asIs(ANVIL, 'Anvil', 'anvil'), asIs('Objects/Small Items/Tools, Smithing.png', 'Tools, Smithing', 'tongs, hammer and poker hung on the back wall'),
      derived(WALLS, 'Brick Wall Block Edging', 'grey brick darkened as the shaded back wall'),
      derived(GRIT, 'Gritty Dirt', 'workshop floor'),
      derived(BORDER, 'Textured Wood Border', 'timber posts, tie beam and wood colours for the gable'),
      project('open-fronted shed layout'),
    ], 'derived', { kind: 'workshop', footprintSize: [3, 2], anchor: [16 + eave, F], sortY: F - 1, footprint: rectFoot(3, 2), door: [eave + w / 2, F], entrance: [[1, 1]], animations: [smokeAt(chimX + 9, chimTop)], note: `the roof overhangs ${eave}px on each side: the image starts ${eave}px left of the footprint` });
  }

  // ======================= watchtower, 2x2: tall stone tower, corbelled crenellated top =======================
  {
    const W = 64, front = 10, bodyH = 122;
    const Hh = 214, F = Hh;
    const img = new Img(W, Hh);
    const bx0 = 7, bx1 = 56;
    const bodyTop = F - front - bodyH;
    block(img, bx0, bx1, F - front, bodyH, 6, stoneFace, flagTex, { band: stoneBand });
    // corbelled parapet, wider than the body
    const px0 = 2, px1 = 61, pFront = bodyTop + 18, pH = 18, pD = 36;
    block(img, px0, px1, pFront, pH, pD, stoneFace, flagTex);
    merlons(img, px0 + 2, px1 - 2, pFront - pH - pD + 6, darken(stoneFace, 0.8), capTex, { w: 5, gap: 3, h: 5, d: 3 });
    for (let x = px0 + 3; x < px1 - 2; x += 6) for (let k = 0; k < 4; k++) { img.set(x, pFront + k, ...pal('stone', 3), 255); img.set(x + 1, pFront + k, ...pal('stone', 2), 255); img.set(x + 2, pFront + k, ...pal('stone', 0), 255); }
    for (let x = bx0; x <= bx1; x++) img.set(x, pFront + 4, ...pal('outline', 1), 255);
    merlons(img, px0, px1, pFront - pH + 1, stoneFace, capTex, { w: 6, gap: 3, h: 8, d: 4 });
    const flag = flagPole(img, 'watchtower_flag', 44, 6, pFront - pH - pD + 10, 'cloth_cool');
    slit(img, 31, pFront + 14, 10); slit(img, 31, bodyTop + 62, 10);
    img.drawAll(smallArchWin(true), 24, bodyTop + 30);
    gateArch(img, W / 2, F - front, archedSmall);
    for (let x = 22; x < 42; x++) for (let y = F - front; y < F - front + 4; y++) img.set(x, y, ...(y === F - front ? pal('stone', 4) : pal('stone', 2)), 255); // doorstep
    outlineOutside(img, OUTLINE);
    building('watchtower', img, [
      derived(JAGGED, 'Jagged Stone Walls', 'blue-grey stone as tower faces and paving; shaded faces snapped to the Liberated Palette'),
      derived(ARCHED, 'Arched Double Doors', 'closed doors downscaled by half as the tower door'),
      derived(WIN, 'Stone Windows A', 'lit arched window shortened and downscaled by half'),
      project('tower shape, corbels, merlons, arrow slits, door arch, step and flagpole'),
    ], 'derived', { kind: 'watchtower', footprintSize: [2, 2], anchor: [16, F], sortY: F - 1, footprint: rectFoot(2, 2), door: [W / 2, F - front], entrance: [[0, 1], [1, 1]], animations: [flag], note: 'about 6.5 tiles tall; the door is in the middle of the south face' });
  }

  // ======================= props: furniture and vehicles =======================
  const ROUGH = 'Objects/Furniture/Table, Rough Wood.png';
  const rough = src(ROUGH);
  const woodRamp = [pal('wood', 0), pal('wood', 1), pal('wood', 2), pal('wood', 3), pal('wood', 4)];
  const metalRamp = [pal('metal', 0), pal('metal', 1), pal('metal', 2), pal('metal', 3)];
  // a spoked cart wheel seen from the side
  const wheel = (img, cx, cy, r) => {
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      const d = Math.hypot(x, y);
      if (d > r + 0.3 || d <= r - 2.6) continue;
      const lit = x + y < -r * 0.5 ? 1 : x + y > r * 0.5 ? -1 : 0;
      img.set(cx + x, cy + y, ...(d > r - 0.8 ? metalRamp[lit > 0 ? 3 : 1] : woodRamp[2 + lit]), 255);
    }
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3 + 0.26;
      for (let t = 1.5; t < r - 2; t += 0.5) img.set(Math.round(cx + Math.cos(a) * t), Math.round(cy + Math.sin(a) * t), ...woodRamp[k === 3 || k === 4 ? 4 : 3], 255);
    }
    img.fillRect(cx - 1, cy - 1, 3, 3, ...metalRamp[1], 255); img.set(cx - 1, cy - 1, ...metalRamp[3], 255);
  };
  // fill a mask with planks; rows of the plank texture follow y
  const plankFill = (img, tex, mask, ox = 0, oy = 0) => texFill(img, tex, mask, ox, oy);

  // ---------- fountain, 2x2: LPC fountain, with three water frames ----------
  {
    const FOUNTAIN = 'Structure/Misc/Fountain A.png';
    const f = src(FOUNTAIN);
    const water = new Set(['58,175,194', '108,220,231', '235,237,233']);
    const isWater = (x, y) => { const p = f.get(x, y); return p[3] && water.has(p.slice(0, 3).join(',')); };
    // Water sheets fall down the tiers and rings spread in the pool: each frame scrolls the water
    // pixels' own pattern 2px down (falling sheets) inside the water mask, so the art stays LPC's.
    const frames = 3, fw = f.w, sheet = new Img(fw * frames, f.h);
    for (let k = 0; k < frames; k++) {
      const fr = f.clone();
      for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
        if (!isWater(x, y)) continue;
        let sy = y - 2 * k;
        while (sy >= 0 && !isWater(x, sy)) sy -= 1;
        if (sy < 0) { sy = y; while (sy + 1 < f.h && isWater(x, sy + 1)) sy++; } // wrap within the run
        const p = f.get(x, sy);
        fr.set(x, y, p[0], p[1], p[2], 255);
      }
      sheet.drawAll(fr, k * fw, 0);
    }
    prop('fountain', sheet, [derived(FOUNTAIN, 'Fountain A', 'three animation frames made by scrolling the water pixels 2px a frame inside the water')], 'derived',
      { kind: 'fountain', frames, frameSize: [fw, f.h], frameMs: 160, loop: true, anchor: [16, f.h - 4], sortY: f.h - 6, footprint: rectFoot(2, 2), footprintSize: [2, 2], note: 'horizontal strip of 3 frames; the basin sits on the 2x2 footprint, the spray rises into the tile behind' });
  }

  // ---------- statue, 1x1: a villager (knight) cast in stone on a pillar base ----------
  if (ext.manifest && ext.loadImg) {
    const PILLAR = 'Structure/Pillars/Stone Pillar A.png';
    const plinth = cropTrim(src(PILLAR), 96, 72, 32, 24).img;
    const look = { ...ext.manifest.presets.knight.look, parts: ext.manifest.presets.knight.look.parts.filter((p) => !/shadow/.test(p.part)) };
    const fr = ext.compose(ext.manifest, look, 'idle', 's', 0, ext.loadImg);
    const fig = trim(new Img(fr.width, fr.height, Buffer.from(fr.data))).img;
    const stone = [pal('outline', 1), pal('stone', 0), pal('stone', 1), pal('stone', 2), pal('stone', 3), pal('stone', 4), pal('highlight', 0)];
    const carved = recolourByLuminance(fig, stone);
    const img = new Img(32, plinth.h + carved.h - 2);
    img.drawAll(plinth, Math.floor((32 - plinth.w) / 2), img.h - plinth.h);
    img.drawAll(carved, Math.floor((32 - carved.w) / 2), 0);
    outlineOutside(img, OUTLINE);
    const used = new Map();
    for (const p of look.parts) for (const l of ext.manifest.parts[p.part].layers) for (const c of files[l.file]?.credits || []) used.set(JSON.stringify(c), c);
    const figCredits = [...used.values()].map((c) => ({ ...c, notes: `${c.notes || ''} / modified for Agent Village: the knight look composed in its idle pose and recoloured to stone greys for a statue`.replace(/^ \/ /, '') }));
    prop('statue', img, [derived(PILLAR, 'Stone Pillar A', 'pillar base as the plinth'), ...figCredits], 'derived',
      { kind: 'statue', anchor: [16, img.h - 1], sortY: img.h - 2, footprint: [[0, 0]] });
  }

  // ---------- bench, 1x1: slatted seat and back from the rough table's planks ----------
  {
    const table = rough.crop(8, 20, 80, 26); // the table top: planks with grain
    const img = new Img(32, 26);
    const slat = (y, h, f) => { const t = f === 1 ? table : darken(table, f); for (let yy = 0; yy < h; yy++) img.draw(t, 4, 4 + yy * 3, 30, 1, 1, y + yy); };
    // back rest: two slats on two posts
    for (const px of [3, 27]) for (let y = 2; y < 21; y++) { img.set(px, y, ...woodRamp[2], 255); img.set(px + 1, y, ...woodRamp[1], 255); }
    slat(3, 3, 1); slat(8, 3, 1);
    // seat (lit top, then its front edge in shade), legs
    slat(14, 5, 1.12);
    slat(19, 2, 0.7);
    for (const px of [3, 27]) for (let y = 21; y < 25; y++) { img.set(px, y, ...woodRamp[1], 255); img.set(px + 1, y, ...woodRamp[0], 255); }
    outlineOutside(img, OUTLINE);
    prop('bench', img, [derived(ROUGH, 'Tables, Rough Wood', 'table-top planks cut into seat and back slats'), project('bench frame, posts and legs')], 'derived',
      { kind: 'bench', anchor: [16, 25], sortY: 20, footprint: [[0, 0]], seat: { note: 'a villager sitting here plays sit pose 2 (column 2) facing south, anchored on the bench tile with feet at its front edge, drawn after the bench' } });
  }

  // ---------- signpost, 1x1: a post with two arrow boards ----------
  {
    const img = new Img(32, 50);
    for (let y = 8; y < 48; y++) { img.set(14, y, ...woodRamp[3], 255); img.set(15, y, ...woodRamp[2], 255); img.set(16, y, ...woodRamp[2], 255); img.set(17, y, ...woodRamp[1], 255); }
    const board = (y, dir, len) => {
      const x0 = dir > 0 ? 9 : 32 - 9 - len;
      plankFill(img, planks, (x, yy) => {
        if (yy < y || yy > y + 6) return false;
        const k = dir > 0 ? x - x0 : x0 + len - 1 - x;
        if (k < 0) return false;
        if (k < len - 4) return true;
        return k < len && Math.abs(yy - (y + 3)) <= len - 1 - k;
      }, 0, 40 - y);
      for (let k = 3; k < len - 6; k += 3) img.set(dir > 0 ? x0 + k : x0 + len - 1 - k, y + 3, ...woodRamp[0], 255);
    };
    board(10, 1, 21); board(19, -1, 19); board(28, 1, 16);
    for (let x = 11; x < 21; x++) img.set(x, 48, ...pal('soil', 1), 255);
    outlineOutside(img, OUTLINE);
    prop('signpost', img, [derived(BRIDGE, 'Wood Bridge A (rails, no rails)', 'plank texture cut into arrow boards'), project('post, arrow shapes and lettering marks')], 'derived',
      { kind: 'signpost', anchor: [16, 48], sortY: 47, footprint: [[0, 0]] });
  }

  // ---------- hay bale, 1x1: a tied bale of the LPC straw ----------
  {
    const HAY = 'Objects/Small Items/Hay & Straw.png';
    const hay = src(HAY);
    const straw = hay.crop(76, 30, 40, 50);
    const img = new Img(32, 30);
    const x0 = 2, x1 = 29, top = 4, mid = 13, bot = 28;
    texFill(img, lighten(straw, 1.08), (x, y) => x >= x0 && x <= x1 && y >= top && y < mid);
    texFill(img, darken(straw, 0.86), (x, y) => x >= x0 && x <= x1 && y >= mid && y <= bot, 0, 7);
    const tw = darken(straw, 0.55).get(5, 5);
    for (const tx of [9, 21]) { for (let y = top; y <= bot; y++) img.set(tx, y, ...pal('wood', 1), 255); for (let y = top; y < mid; y++) img.set(tx + 1, y, ...pal('wood', 2), 255); }
    for (let x = x0; x <= x1; x++) img.set(x, mid, ...tw.slice(0, 3), 255);
    // stray straws along the edges
    for (const [x, y] of [[4, 3], [11, 3], [17, 2], [25, 3], [1, 8], [30, 10], [1, 19], [30, 22], [6, 29], [18, 29]]) img.set(x, y, ...straw.get(10, 20).slice(0, 3), 255);
    outlineOutside(img, darkestOf(straw));
    prop('hay_bale', img, [derived(HAY, 'Hay & Straw', 'straw texture shaped into a tied bale (top lit, front one step darker)'), project('bale shape and twine')], 'derived',
      { kind: 'hay_bale', anchor: [16, 29], sortY: 28, footprint: [[0, 0]] });
  }

  // ---------- cart, 2x1: a two-wheeled hand cart, handles to the east ----------
  {
    const img = new Img(64, 40);
    // handles (behind and in front of the bed)
    const handle = (y0, shade) => { for (let x = 38; x < 63; x++) { const y = y0 + Math.floor((x - 38) / 6); img.set(x, y, ...woodRamp[shade], 255); img.set(x, y + 1, ...woodRamp[shade - 1], 255); } };
    handle(19, 2);
    // bed: inside (darker planks) above the front board
    plankFill(img, darken(planks, 0.75), (x, y) => x >= 6 && x <= 42 && y >= 12 && y < 18);
    plankFill(img, planks, (x, y) => x >= 4 && x <= 44 && y >= 18 && y < 29, 0, 6);
    for (let x = 4; x <= 44; x++) { img.set(x, 11, ...woodRamp[4], 255); img.set(x, 18, ...woodRamp[4], 255); img.set(x, 28, ...woodRamp[0], 255); }
    for (const x of [4, 44]) for (let y = 11; y < 29; y++) img.set(x, y, ...woodRamp[1], 255);
    handle(23, 3);
    // leg at the handle end, wheel under the middle of the bed
    for (let y = 26; y < 37; y++) { img.set(56, y, ...woodRamp[2], 255); img.set(57, y, ...woodRamp[1], 255); }
    wheel(img, 20, 29, 9);
    outlineOutside(img, OUTLINE);
    prop('cart', img, [derived(BRIDGE, 'Wood Bridge A (rails, no rails)', 'plank texture for the cart bed'), project('hand cart shape, wheel, handles and leg')], 'derived',
      { kind: 'cart', anchor: [16, 38], sortY: 37, footprint: [[0, 0], [1, 0]], facing: 'e', flipForWest: true });
  }

  // ---------- wagon, 2x1: a covered wagon, shaft to the east ----------
  {
    const img = new Img(64, 52);
    const cloth = awnings.crop(66, 24, 26, 14);
    const clothD = darken(cloth, 0.82);
    // shaft
    for (let x = 46; x < 64; x++) { img.set(x, 37, ...woodRamp[3], 255); img.set(x, 38, ...woodRamp[1], 255); }
    // far wheels peeking out
    wheel(img, 13, 41, 8); wheel(img, 40, 42, 7);
    // bed
    plankFill(img, planks, (x, y) => x >= 3 && x <= 47 && y >= 30 && y < 40, 0, 4);
    for (let x = 3; x <= 47; x++) { img.set(x, 30, ...woodRamp[4], 255); img.set(x, 39, ...woodRamp[0], 255); }
    // canvas cover on hoops: a rounded hood, lit from the upper left, folds at the hoops
    const cx = 25, rx = 23, top = 6, base = 31;
    texFill(img, cloth, (x, y) => {
      if (x < cx - rx || x > cx + rx || y >= base) return false;
      const u = (x - cx) / rx;
      return y >= top + Math.round((base - top) * (1 - Math.sqrt(Math.max(0, 1 - u * u * 0.85))) * 0.9);
    });
    for (let y = top; y < base; y++) for (let x = cx - rx; x <= cx + rx; x++) {
      const p = img.get(x, y);
      if (!p[3]) continue;
      if (x > cx + rx * 0.35 || y > base - 6) img.set(x, y, ...clothD.get(x % clothD.w, y % clothD.h).slice(0, 3), 255);
      if ([cx - 14, cx, cx + 14].includes(x)) img.set(x, y, ...darken(cloth, 0.7).get(3, 3).slice(0, 3), 255);
    }
    // the open back of the hood shows the dark inside (west end)
    for (let y = 16; y < 30; y++) for (let x = 3; x < 7; x++) if (img.get(x, y)[3]) img.set(x, y, ...pal('outline', 1), 255);
    // near wheels
    wheel(img, 11, 42, 9); wheel(img, 38, 43, 8);
    outlineOutside(img, OUTLINE);
    prop('wagon', img, [derived(BRIDGE, 'Wood Bridge A (rails, no rails)', 'plank texture for the wagon bed'), derived(AWN, 'Window Awnings A', 'white awning canvas as the wagon cover, the far side and folds one step darker'), project('wagon shape, hoops, wheels and shaft')], 'derived',
      { kind: 'wagon', anchor: [16, 51], sortY: 50, footprint: [[0, 0], [1, 0]], facing: 'e', flipForWest: true });
  }

  // ---------- rowboat, 2x1: floating, bow to the east, waterline and wake ----------
  {
    const img = new Img(64, 32);
    const cy = 16, L = 28, cx = 31;
    const half = (x) => { const u = (x - cx) / L; if (u < -1 || u > 1) return -1; return u > 0 ? 9 * Math.sqrt(1 - u ** 1.6) : 9 * Math.sqrt(1 - Math.min(1, u * u * 1.3) * 0.75) - (u < -0.97 ? 3 : 0); };
    // foam ring at the waterline (on the water, around the hull)
    for (let y = 0; y < 32; y++) for (let x = 0; x < 64; x++) {
      const h = half(x);
      const dy = Math.abs(y - (cy + 3));
      if (h >= 0 && dy <= h + 1.5 && dy > h - 0.5) img.set(x, y, ...hexRgb((x + y) % 3 ? '#a4dddb' : '#e0f2f3'), 255);
    }
    // hull side above the waterline (planks), then the gunwale and the inside
    plankFill(img, planks, (x, y) => { const h = half(x); return h >= 0 && y > cy && y <= cy + h * 0.45 + 2 && Math.abs(x - cx) < L; }, 0, 3);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 64; x++) {
      const h = half(x);
      if (h < 0) continue;
      const r = Math.abs(y - cy) / Math.max(0.5, h * 0.62);
      if (y > cy + 1 && r > 1) continue;
      if (r <= 1) {
        const rim = r > 0.72;
        if (rim) img.set(x, y, ...woodRamp[y < cy ? 4 : 3], 255);
        else img.set(x, y, ...darken(planks, 0.72).get(x % planks.w, (y * 2) % planks.h).slice(0, 3), 255);
      }
    }
    // thwarts (seats) and oars resting along the sides
    for (const sx of [cx - 9, cx + 6]) for (let y = cy - 4; y <= cy + 4; y++) { const h = half(sx); if (Math.abs(y - cy) < h * 0.5) { img.set(sx, y, ...woodRamp[3], 255); img.set(sx + 1, y, ...woodRamp[2], 255); img.set(sx + 2, y, ...woodRamp[1], 255); } }
    for (let x = cx - 16; x < cx + 14; x++) { img.set(x, cy - 2, ...woodRamp[4], 255); }
    for (let x = cx + 10; x < cx + 16; x++) { img.set(x, cy - 3, ...woodRamp[3], 255); img.set(x, cy - 1, ...woodRamp[3], 255); }
    outlineOutside(img, OUTLINE);
    prop('rowboat', img, [derived(BRIDGE, 'Wood Bridge A (rails, no rails)', 'plank texture for the hull, the inside one step darker'), project('boat shape, seats, oar, waterline foam')], 'derived',
      { kind: 'rowboat', placeOn: 'water', anchor: [16, 24], sortY: 22, footprint: [[0, 0], [1, 0]], facing: 'e', flipForWest: true, note: 'sits on water: the foam ring is the waterline; no ground shadow' });
  }

  // ---------- quarry, 2x2: a worked rock face, cut blocks, a timber hoist ----------
  {
    const ROCKS = 'Terrain/Rocks, Grasslands.png';
    const boulder = cropTrim(src(ROCKS), 0, 256, 64, 91).img;
    const W = 64, Hh = 104, F = Hh;
    const img = new Img(W, Hh);
    // the rock mass at the back of the footprint
    img.drawAll(boulder, 0, F - 24 - boulder.h);
    // a cut face: stepped benches of dressed stone where blocks have been taken
    // dressed faces: the rock's own colours on flat planes, with coursing marks where blocks were split
    const rockTex = boulder.crop(14, 30, 30, 30);
    const cut = (() => { const t = rampShift(rockTex, 1, boulder); for (let y = 0; y < t.h; y += 7) for (let x = 0; x < t.w; x++) if (t.get(x, y)[3]) t.set(x, y, ...darkestOf(rockTex), 255); return t; })();
    const cutTop = rampShift(rockTex, 3, boulder);
    block(img, 10, 40, F - 30, 22, 6, cut, cutTop, { open: true });
    block(img, 22, 52, F - 42, 18, 6, darken(cut, 0.92), cutTop, { open: true });
    for (const [x, y] of [[14, F - 46], [30, F - 40], [36, F - 50], [44, F - 56]]) { img.set(x, y, ...pal('outline', 1), 255); img.set(x + 1, y + 1, ...pal('outline', 1), 255); } // chisel marks
    // rubble on the quarry floor
    const peb = cropTrim(src(ROCKS), 163, 333, 27, 14).img;
    img.drawAll(peb, 26, F - 24);
    // cut blocks stacked at the front left
    const cube = (x, y) => block(img, x, x + 11, y, 8, 5, cut, cutTop);
    cube(2, F - 4); cube(14, F - 4); cube(8, F - 12);
    // timber hoist on the right: two posts, a beam, rope and a hanging block
    const post = (x, y0, y1) => { for (let y = y0; y < y1; y++) { img.set(x, y, ...beamC[2], 255); img.set(x + 1, y, ...beamC[1], 255); img.set(x + 2, y, ...beamC[0], 255); } };
    post(44, F - 62, F - 6); post(58, F - 62, F - 10);
    for (let x = 40; x < 63; x++) { img.set(x, F - 64, ...beamC[2], 255); img.set(x, F - 63, ...beamC[1], 255); img.set(x, F - 62, ...beamC[0], 255); }
    for (let y = F - 61; y < F - 34; y++) img.set(51, y, ...pal('sand', 1), 255);
    block(img, 47, 55, F - 26, 7, 4, cut, cutTop);
    for (let x = 47; x <= 55; x++) img.set(x, F - 34, ...pal('sand', 0), 255);
    outlineOutside(img, OUTLINE);
    building('quarry', img, [
      derived(ROCKS, 'Rocks', 'large grey rock as the rock mass, its colours flattened into cut faces and dressed blocks; grey pebbles as rubble'),
      derived(BORDER, 'Textured Wood Border', 'timber colours for the hoist'),
      project('cut benches, blocks, hoist frame, rope and chisel marks'),
    ], 'derived', { kind: 'quarry', footprintSize: [2, 2], anchor: [16, F], sortY: F - 1, footprint: rectFoot(2, 2), entrance: [[0, 1], [1, 1]], workFrom: 'a miner stands on an entrance tile facing north and plays tool_axe with tool.pickaxe' });
  }

  // ---------- mine, 2x2: a shallow turf cut with a shaft below it ----------
  {
    const F = 64;
    const img = new Img(64, F);
    const rect = (x, y, w, h, ramp, step) => img.fillRect(x, y, w, h, ...pal(ramp, step));
    const shape = (points, ramp, step) => {
      const colour = pal(ramp, step);
      for (let y = 0; y < img.h; y++) {
        const crossings = [];
        for (let i = 0; i < points.length; i++) {
          const [ax, ay] = points[i], [bx, by] = points[(i + 1) % points.length];
          if ((ay > y + 0.5) !== (by > y + 0.5)) crossings.push(ax + (bx - ax) * (y + 0.5 - ay) / (by - ay));
        }
        crossings.sort((a, b) => a - b);
        for (let i = 0; i < crossings.length; i += 2) {
          const left = Math.ceil(crossings[i] - 0.5);
          img.fillRect(left, y, Math.ceil(crossings[i + 1] - 0.5) - left, 1, ...colour);
        }
      }
    };

    // Broken sod and exposed ground around the cut, with a worn path to the south.
    shape([[5, 17], [12, 9], [22, 7], [26, 4], [43, 5], [53, 10], [61, 22], [60, 36], [55, 46], [59, 52], [54, 58], [44, 59], [43, 64], [28, 64], [25, 56], [12, 53], [5, 43], [2, 29]], 'grass', 1);
    shape([[6, 19], [14, 10], [27, 6], [42, 7], [52, 11], [57, 21], [54, 37], [46, 45], [40, 46], [30, 52], [16, 48], [7, 40], [5, 28]], 'grass', 3);
    shape([[8, 19], [17, 12], [25, 11], [30, 8], [43, 10], [54, 17], [58, 29], [55, 39], [47, 45], [44, 53], [44, 58], [40, 64], [29, 64], [27, 55], [21, 49], [11, 45], [6, 35]], 'soil', 0);
    shape([[8, 20], [17, 13], [26, 12], [31, 9], [43, 11], [51, 16], [47, 22], [28, 21], [17, 30], [11, 39], [7, 33]], 'soil', 2);
    for (const [x, y] of [[7, 17], [13, 12], [24, 9], [9, 37], [12, 44], [51, 17], [56, 35], [18, 47], [48, 49], [24, 51]]) {
      rect(x, y, 3, 1, 'soil', 3);
      rect(x + 1, y + 1, 2, 1, 'wood', 2);
    }

    // The far wall shows horizontal seams. The near wall is a narrow, broken lip.
    shape([[10, 22], [17, 16], [28, 13], [41, 14], [50, 18], [54, 26], [52, 37], [44, 44], [38, 46], [30, 46], [21, 44], [14, 40], [9, 33]], 'roof', 1);
    shape([[10, 23], [18, 17], [28, 14], [42, 15], [50, 19], [51, 25], [44, 24], [39, 22], [28, 22], [21, 25], [17, 34], [11, 33]], 'stone', 1);
    shape([[10, 23], [18, 17], [28, 14], [40, 15], [44, 17], [28, 17], [18, 21], [13, 27], [12, 32], [10, 30]], 'stone', 3);
    shape([[18, 32], [24, 27], [31, 24], [40, 24], [48, 28], [51, 34], [44, 40], [37, 43], [25, 42], [19, 39]], 'roof', 0);
    shape([[12, 35], [20, 40], [26, 41], [30, 44], [42, 43], [51, 36], [54, 32], [52, 39], [45, 44], [39, 46], [30, 46], [21, 44], [14, 40]], 'roof', 3);
    shape([[18, 29], [22, 26], [30, 23], [37, 23], [34, 26], [28, 26], [25, 29], [24, 34], [20, 36]], 'roof', 2);
    shape([[23, 33], [27, 30], [30, 29], [31, 30], [27, 34], [26, 38], [23, 37]], 'roof', 1);
    shape([[45, 21], [50, 22], [52, 26], [53, 32], [49, 37], [45, 38], [48, 33], [47, 28]], 'roof', 2);
    shape([[25, 43], [28, 41], [33, 42], [30, 45]], 'stone', 0);
    shape([[43, 41], [47, 38], [51, 37], [47, 42]], 'stone', 0);
    for (const [x, y, w] of [[13, 27, 4], [18, 23, 5], [23, 19, 5], [30, 20, 8], [39, 19, 5], [46, 22, 3]]) {
      rect(x, y, w, 1, 'roof', 2);
    }

    // Low timber shoring on the far and side edges. The left ladder fades into the shaft.
    shape([[15, 16], [21, 13], [28, 12], [41, 12], [49, 15], [51, 18], [46, 18], [39, 15], [27, 15], [18, 19]], 'wood', 2);
    shape([[15, 16], [21, 13], [28, 12], [41, 12], [49, 15], [49, 16], [40, 14], [27, 14], [20, 16], [16, 18]], 'wood', 4);
    for (const [x, y, h] of [[16, 16, 8], [27, 13, 8], [39, 13, 7], [48, 17, 9], [51, 26, 9]]) {
      rect(x, y, 4, h, 'wood', 1);
      rect(x, y, 2, h - 1, 'wood', 3);
      rect(x, y, 3, 1, 'wood', 4);
    }
    for (let y = 20; y < 39; y++) {
      const x = 13 + Math.floor((y - 20) / 3);
      const step = y < 30 ? 4 : y < 35 ? 3 : 1;
      if (y % 4 === 1) rect(x, y, 8, 1, 'wood', step);
      rect(x, y, 2, 1, 'wood', step);
      rect(x + 7, y, 2, 1, 'wood', Math.max(1, step - 1));
    }

    // Tracks climb through a break in the near lip. The cart has an open tub and flanged wheels.
    for (let y = 39; y < F; y++) {
      const x = 31 + Math.floor((y - 39) / 8);
      if (y % 4 === 0) rect(x - 2, y, 12, 2, 'wood', y < 46 ? 1 : 2);
      rect(x, y, 2, 1, 'stone', y < 46 ? 0 : 2);
      rect(x + 7, y, 2, 1, 'stone', y < 46 ? 0 : 3);
    }
    shape([[27, 49], [42, 48], [46, 52], [43, 59], [29, 59], [26, 54]], 'wood', 1);
    rect(30, 56, 4, 4, 'metal', 0);
    rect(40, 56, 4, 4, 'metal', 0);
    rect(31, 57, 2, 2, 'stone', 2);
    rect(41, 57, 2, 2, 'stone', 2);
    shape([[25, 48], [29, 44], [42, 44], [47, 48], [42, 56], [30, 56]], 'stone', 0);
    shape([[25, 48], [29, 44], [42, 44], [47, 48], [42, 51], [30, 51]], 'stone', 4);
    shape([[28, 48], [30, 45], [41, 45], [44, 48], [41, 50], [31, 50]], 'metal', 0);
    shape([[30, 48], [32, 46], [34, 46], [36, 48], [34, 49], [31, 49]], 'stone', 3);
    shape([[35, 48], [38, 46], [41, 47], [42, 49], [36, 49]], 'stone', 1);
    shape([[27, 50], [30, 51], [33, 55], [30, 55]], 'stone', 2);
    rect(33, 52, 8, 1, 'stone', 1);

    const ROCKS = 'Terrain/Rocks, Grasslands.png';
    const rubble = trim(downsampleMode(cropTrim(src(ROCKS), 163, 333, 27, 14).img, 2)).img;
    for (let i = 3; i < rubble.data.length; i += 4) rubble.data[i] = rubble.data[i] >= 128 ? 255 : 0;
    img.drawAll(darken(rubble, 0.83), 50, 45, { flipX: true });
    img.drawAll(rubble, 47, 48);
    img.drawAll(rubble.crop(2, 0, 6, 5), 56, 52);
    building('mine', img, [
      derived(ROCKS, 'Rocks', 'grey pebbles for the low heap beside the rail'),
      project('turf cut, shaded shaft, timber shoring, ladder, rail and ore cart'),
    ], 'derived', { kind: 'mine', footprintSize: [2, 2], anchor: [16, F], sortY: F - 1, footprint: rectFoot(2, 2), door: [36, F], entrance: [[0, 1], [1, 1]] });
  }

  return { buildings, props };
}
