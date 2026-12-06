// Town pieces: road and tilled-soil ground sets, bridges, walls, fences, gates,
// crops, small buildings, the town hall, construction stages and young trees.
//
// Every piece says where it came from:
//   source  - an LPC Revised sprite used as it is (cropped)
//   derived - LPC Revised art recombined, recoloured or downscaled by code
//             (credited to the original artists, with a note of the change)
//   project - drawn in code for this project with AI assistance, CC0
// A piece can mix derived and project parts; its credits then list both.
import fs from 'node:fs';
import path from 'node:path';
import { Img, load } from './img.mjs';
import { gableRoof } from './roofs.mjs';
import { flutter } from './building-animations.mjs';
import { makeRevisedCredit } from './build-world.mjs';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';
import { trim, cropTrim, hcat, vcat, texFill, outlineInside, outlineOutside, downsampleMode, recolourByLuminance, hexRgb, lum, colourCounts } from './pixel.mjs';
import { N, E, S, W } from '../runtime/town.mjs';

const T = 32;
const BLOB = { 1: [0, 0], 3: [1, 0], 2: [2, 0], 5: [0, 1], 10: [2, 1], 4: [0, 2], 12: [1, 2], 8: [2, 2] };
const INNER = { 14: [0, 0], 13: [1, 0], 11: [0, 1], 7: [1, 1] };

export function buildTown(revRoot, outDir, files, palette) {
  const root = path.resolve(revRoot);
  const credit = makeRevisedCredit(root);
  const src = (rel) => load(path.join(root, rel));
  const pal = (ramp, step) => {
    const r = palette.ramps[ramp];
    return hexRgb(r.colours[step < 0 ? r.count + step : step]);
  };
  const OUTLINE = pal('outline', 0);
  const project = (what) => ({ ...PROJECT_CREDIT, sources: [`drawn in code: tools/asset-pipeline/lib/build-town.mjs (${what})`] });
  const derived = (rel, entry, change) => {
    const c = credit(rel, entry);
    return { ...c, notes: `${c.notes} / modified for Agent Village: ${change}` };
  };
  const save = (img, rel, credits, kind, origin) => {
    if (img.isEmpty(0, 0, img.w, img.h)) throw new Error(`${rel}: empty image`);
    img.save(path.join(outDir, rel));
    files[rel] = { kind, origin, credits };
    return rel;
  };
  const features = {};
  const sprite = (id, img, credits, origin, meta) => {
    const file = save(img, `world/town/${id}.png`, credits, 'town', origin);
    features[id] = { file, size: [img.w, img.h], origin, anchor: meta.anchor ?? [16, img.h], sortY: meta.sortY ?? (meta.anchor ? meta.anchor[1] : img.h), footprint: meta.footprint ?? [[0, 0]], ...meta };
    return id;
  };

  // ---------- shared source art ----------
  const terrainRel = 'Terrain/terrain_summer.png';
  const terrain = src(terrainRel);
  const FENCE = 'Structure/Fences/Plain Fence A.png';
  const fence = src(FENCE);
  const WALLS = 'Structure/Walls/Brick Wall Block Edging.png';
  const walls = src(WALLS);
  const panel = (col, row) => walls.crop(col * 96, row * 96, 96, 96); // 6 colours of 96x96 brick panels
  const greyPanel = panel(1, 0), beigePanel = panel(0, 0), brownPanel = panel(1, 2);
  const ROOF = 'Structure/Roofing/Gable Shingle Roof A.png';
  const roofs = src(ROOF);
  const DOOR12 = 'Structure/Doors/32x48px Doors/12 Panel Door A.png';
  const door12 = src(DOOR12).crop(224, 16, 32, 48);
  const darkestOf = (img) => colourCounts([{ img }]).map((c) => c.rgb).sort((a, b) => lum(a) - lum(b))[0];

  // ---------- 1. road: cobbles with a kerb, shaped by marching squares ----------
  // Fill = the dirt fill tiles recoloured to the stone ramp (rounded clods read as cobbles).
  // Each corner-set tile is road where the bilinear blend of its four corners is at least one
  // half, so straight edges fall exactly on cell boundaries (a one-cell road is 32px wide) and
  // corners are rounded. Drawn after the grass with a 1px kerb, like a made road.
  const stoneRamp = palette.ramps.stone.colours.map(hexRgb);
  const cobbles = recolourByLuminance(terrain.crop(3 * T, 3 * T, 3 * T, T), stoneRamp);
  const roadSheet = new Img(5 * T, 3 * T);
  const fillA = cobbles.crop(0, 0, T, T), fillB = cobbles.crop(T, 0, T, T);
  roadSheet.drawAll(fillA, 3 * T, 2 * T);
  roadSheet.drawAll(fillB, 4 * T, 2 * T);
  const C = { nw: 8, ne: 4, sw: 2, se: 1 };
  const roadMask = (m) => (x, y) => {
    const u = (x + 0.5) / T, v = (y + 0.5) / T;
    const f = (k) => (m & C[k] ? 1 : 0);
    return f('nw') * (1 - u) * (1 - v) + f('ne') * u * (1 - v) + f('sw') * (1 - u) * v + f('se') * u * v >= 0.5;
  };
  for (const [maskStr, pos] of [...Object.entries(BLOB).map(([m, p]) => [m, p]), ...Object.entries(INNER).map(([m, p]) => [m, [p[0] + 3, p[1]]])]) {
    const m = Number(maskStr);
    const t = new Img(T, T);
    texFill(t, fillA, roadMask(m));
    outlineInside(t, stoneRamp[0], () => true);
    roadSheet.drawAll(t, pos[0] * T, pos[1] * T);
  }
  const roadFile = save(roadSheet, 'world/terrain/road.png', [derived(terrainRel, 'Terrain (all seasons)', 'road set: dirt fill recoloured to stone greys, cut to marching-squares road shapes, 1px kerb added')], 'terrain', 'derived');
  // tilled soil: the LPC Revised sheet as it is
  const tilledRel = 'Terrain/tilled_soil.png';
  const tilledFile = 'world/terrain/tilled_soil.png';
  fs.copyFileSync(path.join(root, tilledRel), path.join(outDir, tilledFile));
  files[tilledFile] = { kind: 'terrain', origin: 'source', credits: [credit(tilledRel, 'Tilled Soil')] };
  const terrainSets = {
    road: { sheet: roadFile, blob: [0, 0], inner: [3, 0], fills: [[3, 2], [4, 2]], outside: 'transparent', note: 'cobbles with a kerb; drawn after grass; straight edges on cell boundaries' },
    tilled_soil: { sheet: tilledFile, blob: [0, 0], inner: [3, 2], fills: [[1, 1]], outside: 'transparent', note: 'furrowed soil; drawn after grass' },
  };

  // ---------- 2. fences: 16 pieces from Plain Fence A, chosen by a 4-neighbour mask ----------
  const railL = fence.crop(32, 64, 11, 32), railR = fence.crop(53, 64, 11, 32);
  const postPlain = fence.crop(139, 96, 10, 32), postLine = fence.crop(107, 64, 10, 32);
  const fenceCredit = [derived(FENCE, 'Plain Fence A', 'rails and posts recombined into one piece per neighbour mask')];
  const fencePieces = {};
  for (let m = 0; m < 16; m++) {
    const img = new Img(T, T);
    if (m & W) img.drawAll(railL, 0, 0);
    if (m & E) img.drawAll(railR, 21, 0);
    img.drawAll(m & S ? postLine : postPlain, 11, 0);
    fencePieces[m] = sprite(`fence.${m}`, img, fenceCredit, 'derived', { kind: 'fence', mask: m, anchor: [16, 32], sortY: 31 });
  }

  // ---------- 3. walls: a low stone wall, 16 pieces drawn from a plan footprint ----------
  // Plan: a 16px band through the tile centre plus an arm to each connected side. The cap is
  // the plan lifted by H; a face of H pixels hangs below every south-facing edge.
  const H = 24;
  const JAGGED = 'Structure/Walls/Jagged Stone Walls.png';
  const coping = src(JAGGED).crop(96, 0, 32, 32), brick = greyPanel.crop(16, 8, 32, 72), base = greyPanel.crop(16, 80, 32, 8);
  const wallDark = darkestOf(greyPanel);
  const drawWall = (foot, m, tex = { coping, brick, base }) => {
    const img = new Img(T, T + H);
    // cap
    texFill(img, tex.coping, (x, y) => foot(x, y));
    // faces below south edges
    for (let x = 0; x < T; x++) for (let p = 0; p < T; p++) {
      if (!foot(x, p) || foot(x, p + 1)) continue;
      for (let r = 0; r < H; r++) {
        const y = p + 1 + r;
        const t = r >= H - 8 ? tex.base.get(x % tex.base.w, r - (H - 8)) : tex.brick.get(x % tex.brick.w, r % tex.brick.h);
        img.set(x, y, t[0], t[1], t[2], 255);
      }
      img.set(x, p + 1, ...wallDark, 255); // line between cap and face
    }
    outlineInside(img, wallDark, (x, y) => (x < 0 ? !!(m & W) : x >= T ? !!(m & E) : y < 0 ? !!(m & N) : false));
    return img;
  };
  const band = (v) => v >= 8 && v < 24;
  const wallFoot = (m) => (x, p) => (band(x) && band(p)) || ((m & N) && band(x) && p < 8) || ((m & S) && band(x) && p >= 24) || ((m & W) && band(p) && x < 8) || ((m & E) && band(p) && x >= 24);
  const wallCredit = [derived(WALLS, 'Brick Wall Block Edging', 'grey panel cut into cap, brick and base textures and drawn onto wall pieces by neighbour mask; outline from the panel\'s own darkest colour')];
  const wallPieces = {};
  for (let m = 0; m < 16; m++) wallPieces[m] = sprite(`wall.${m}`, drawWall(wallFoot(m), m), wallCredit, 'derived', { kind: 'wall', mask: m, anchor: [16, T + H], sortY: T + H - 1 });

  // ---------- 4. gates ----------
  const DOORFRAME = 'Structure/Doors/32x48px Doors/Doorframe A.png';
  const frames = src(DOORFRAME);
  const gateWoodEW = cropTrim(frames, 288, 0, 96, 64).img; // brown wooden frame
  const gateStoneEW = cropTrim(frames, 96, 64, 96, 64).img; // grey stone frame
  const gatePieces = {};
  gatePieces.ew_fence = sprite('gate.ew_fence', gateWoodEW, [derived(DOORFRAME, 'Doorframe A', 'used alone as an open gateway in a fence')], 'derived',
    { kind: 'gate', orientation: 'ew', style: 'fence', passable: true, anchor: [Math.floor(gateWoodEW.w / 2), gateWoodEW.h], sortY: gateWoodEW.h - 1, footprint: [] });
  { // east-west run, wall: two stone gateposts a little taller than the wall, a timber lintel between
    const posts = drawWall((x, p) => (x < 8 || x >= 24) && band(p), E | W);
    const img = new Img(T, T + H + 8);
    img.drawAll(posts, 0, 8);
    for (let x = 2; x < 30; x++) { img.set(x, 12, ...OUTLINE, 255); img.set(x, 13, ...pal('wood', 3), 255); img.set(x, 14, ...pal('wood', 2), 255); img.set(x, 15, ...pal('wood', 1), 255); img.set(x, 16, ...OUTLINE, 255); }
    for (const x of [2, 29]) for (let y = 12; y <= 16; y++) img.set(x, y, ...OUTLINE, 255);
    gatePieces.ew_wall = sprite('gate.ew_wall', img, [...wallCredit, project('timber lintel over the gateway')], 'derived',
      { kind: 'gate', orientation: 'ew', style: 'wall', passable: true, anchor: [16, img.h], sortY: img.h - 1, footprint: [] });
  }
  { // north-south run, fence: a post at each end, gap between, the gate leaf swung open to the east
    const img = new Img(48, 64);
    img.drawAll(postPlain, 11, 4);
    img.drawAll(railR, 21, 4); img.drawAll(railR, 30, 4);
    const stile = postPlain.crop(3, 0, 4, 32);
    img.drawAll(stile, 40, 9);
    img.drawAll(postPlain, 11, 31);
    gatePieces.ns_fence = sprite('gate.ns_fence', img, [derived(FENCE, 'Plain Fence A', 'posts and rails rearranged into a gateway with the gate leaf swung open')], 'derived',
      { kind: 'gate', orientation: 'ns', style: 'fence', passable: true, anchor: [16, 64], sortY: 63, footprint: [] });
  }
  { // north-south run, wall: two pillars with the gap between
    const pill = (m) => (x, p) => band(x) && (p < 6 || p >= 26) && (p >= 0 || (m & N)) ;
    const img = drawWall((x, p) => band(x) && ((p >= -100 && p < 6) || p >= 26), N | S);
    gatePieces.ns_wall = sprite('gate.ns_wall', img, wallCredit, 'derived', { kind: 'gate', orientation: 'ns', style: 'wall', passable: true, anchor: [16, T + H], sortY: T + H - 1, footprint: [] });
    void pill;
  }

  // ---------- 5. bridges ----------
  // A bridge is the road carried over the water, so its walking deck is exactly the road's band:
  // 32px, on the road tile's own row (east-west) or column (north-south). Everything else is
  // railing: at most 11px above and 6px below the deck (east-west), 5px outside each edge
  // (north-south). The plank and rail pixels are cut from the LPC "Wood Bridge A" sprite; the
  // flat deck is the wide straight bridge's plank texture (laid across the direction of travel),
  // the rails are its cap and baluster pieces re-assembled, and the outlines, landing ends and
  // the deck's side face are drawn here (project-made, dark 1px outline, light from the upper left).
  //
  // East-west pieces are 32 x 49: 11 rows of far rail, the 32-row deck, 6 rows of side face.
  //   anchor [16, 43] puts the deck exactly on the tile's rows; sortY = 43 sorts the front layer
  //   at the tile's bottom edge, in front of a villager standing on the deck.
  // North-south pieces are 42 x 32: a 5px rail, the 32px deck, a 5px rail. anchor [21, 32].
  // A landing covers the half of its bank tile beside the water (16px), so the road shows on
  // the other half and the planks end flush against it.
  const BR_RAILS = 'Structure/Bridges/Wood Bridge A - Rails.png';
  const rails = src(BR_RAILS);
  const brDerived = derived(BR_RAILS, 'Wood Bridge A (rails, no rails)', 'deck planks, rail caps and balusters re-cut from the wide straight bridge and the arched bridge rail, laid flat to the road tile band');
  const brCredit = [brDerived, project('flat deck outline, landing ends and the deck side face')];
  const px = (x, y) => rails.get(x, y).slice(0, 3);
  const OUT = px(0, 16), GAP = px(5, 20), LIGHT = px(1, 16), MID = px(1, 40), DARK = px(5, 31);
  const plank = Array.from({ length: 8 }, (_, i) => px(40, 24 + i)); // one plank period: seam, light, 5 x mid, shade
  const put = (img, x, y, c) => img.set(x, y, c[0], c[1], c[2], 255);

  // --- east-west ---
  const EA = 11, EB = 6, EW_H = EA + 32 + EB; // rows above the deck, rows below it, piece height
  const BAL = [2, 10, 18, 26]; // baluster x positions: 4 per tile, 8px apart
  // cap rows from the arched bridge's rail (its flat middle), balusters from its first full baluster
  const capRow = Array.from({ length: 5 }, (_, i) => px(224 + 30, 17 + i));
  const balCol = (n) => Array.from({ length: n }, (_, i) => [px(224 + 27, 22 + i), px(224 + 28, 22 + i), px(224 + 29, 22 + i)]);
  // one stretch of rail: cap from x0..x1 (inclusive), balusters standing on the tile x positions
  const rail = (img, x0, x1, capTop, balTop, balN, ends) => {
    for (let i = 0; i < 5; i++) for (let x = x0; x <= x1; x++) put(img, x, capTop + i, capRow[i]);
    for (const xe of ends) { // an outline end to the cap, with its corners rounded off
      for (let i = 1; i < 4; i++) put(img, xe, capTop + i, OUT);
      img.set(xe, capTop, 0, 0, 0, 0); img.set(xe, capTop + 4, 0, 0, 0, 0);
    }
    for (const bx of BAL) if (bx >= x0 + 1 && bx + 2 <= x1) balCol(balN).forEach((row, i) => row.forEach((c, k) => put(img, bx + k, balTop + i, c)));
  };
  // deck columns d0..d1 and rail columns r0..r1 (inclusive); ends: x of a rail's outline end
  const ewPart = (name, d0, d1, r0, r1, ends) => {
    const back = new Img(32, EW_H), front = new Img(32, EW_H);
    for (let x = d0; x <= d1; x++) for (let y = 0; y < 32; y++) put(back, x, EA + y, y === 0 || y === 31 ? OUT : plank[x % 8]);
    rail(back, r0, r1, 0, 5, 6, ends); // far rail, above the deck, standing on its top edge
    rail(front, r0, r1, EA + 22, EA + 27, 5, ends); // near rail, over the deck's lower part
    for (let x = d0; x <= d1; x++) { // the deck's side face, below the deck
      const face = [x % 8 === 0 ? GAP : MID, x % 8 === 0 ? GAP : MID, x % 8 === 0 ? GAP : DARK, DARK, GAP, OUT];
      for (let i = 0; i < EB; i++) put(front, x, EA + 32 + i, face[i]);
    }
    const meta = { kind: 'bridge', anchor: [16, EA + 32], sortY: EA + 32, footprint: [] };
    return {
      back: sprite(`bridge.ew_${name}.back`, back, brCredit, 'derived', { ...meta, layer: 'deck' }),
      front: sprite(`bridge.ew_${name}.front`, front, brCredit, 'derived', { ...meta, layer: 'front' }),
    };
  };
  const bridge = { ew: {}, ns: {} };
  bridge.ew.end_w = ewPart('end_w', 16, 31, 17, 31, [17]);
  bridge.ew.mid = ewPart('mid', 0, 31, 0, 31, []);
  bridge.ew.end_e = ewPart('end_e', 0, 15, 0, 13, [13]);

  // --- north-south ---
  // rails 5px wide on each side (outline, light/mid body, outline); caps rounded like the sprite's
  const RL = [OUT, LIGHT, LIGHT, MID, OUT], RR = [OUT, MID, MID, DARK, OUT];
  const nsPart = (name, r0, r1, capTop) => { // deck rows r0..r1; capTop: true = rail ends at r0, false = at r1, null = none
    const img = new Img(42, 32);
    for (let y = r0; y <= r1; y++) for (let x = 0; x < 32; x++) put(img, 5 + x, y, (capTop === true && y === r0) || (capTop === false && y === r1) ? OUT : plank[y % 8]);
    for (let y = r0; y <= r1; y++) for (let k = 0; k < 5; k++) {
      let l = RL[k], r = RR[k];
      const e = capTop === true ? y - r0 : capTop === false ? r1 - y : 9; // rows from the rail's end
      if (e === 0) { if (k === 0 || k === 4) continue; l = r = OUT; }
      put(img, k, y, l); put(img, 37 + k, y, r);
    }
    return sprite(`bridge.ns_${name}`, img, brCredit, 'derived', { kind: 'bridge', layer: 'deck', anchor: [21, 32], footprint: [] });
  };
  bridge.ns.end_n = { deck: nsPart('end_n', 16, 31, true) };
  bridge.ns.mid = { deck: nsPart('mid', 0, 31, null) };
  bridge.ns.end_s = { deck: nsPart('end_s', 0, 15, false) };

  // ---------- 6. crops: wheat in three stages ----------
  const PLANTS_S = 'Terrain/plants_summer.png', PLANTS_A = 'Terrain/plants_autumn.png';
  const ps = src(PLANTS_S), pa = src(PLANTS_A);
  const clump = (img, i) => cropTrim(img, 263 + i * 32, 20, 22, 32).img;
  const crop2 = (img) => { const c = new Img(36, 32); c.drawAll(clump(img, 0), -1, 32 - clump(img, 0).h); c.drawAll(clump(img, 2), 14, 32 - clump(img, 2).h - 1); return c; };
  const soilDark = pal('soil', 0);
  const seed = new Img(36, 32);
  const tip = cropTrim(ps, 268, 20, 12, 12).img;
  for (const [x, yb] of [[3, 17], [13, 17], [23, 17], [7, 29], [17, 29], [27, 29]]) {
    seed.fillRect(x - 1, yb, tip.w + 2, 1, ...soilDark, 255);
    seed.drawAll(tip, x, yb - tip.h);
  }
  const cropCredit = (rel, what) => [derived(rel, 'Plants (all seasons)', what)];
  sprite('crop.seedling', seed, [...cropCredit(PLANTS_S, 'tips of the young grass clump set in two rows of sprouts'), project('soil marks under the sprouts')], 'derived', { kind: 'crop_seedling', anchor: [18, 32], sortY: 31, footprint: [] });
  sprite('crop.growing', crop2(ps), cropCredit(PLANTS_S, 'two grass clumps per tile'), 'derived', { kind: 'crop_growing', anchor: [18, 32], sortY: 31, footprint: [] });
  sprite('crop.ripe', crop2(pa), cropCredit(PLANTS_A, 'two golden autumn grass clumps per tile, read as ripe wheat'), 'derived', { kind: 'crop_ripe', anchor: [18, 32], sortY: 31, footprint: [] });

  // ---------- 7. buildings ----------
  const buildings = {};
  const building = (id, img, credits, origin, meta) => {
    const file = save(img, `world/town/${id}.png`, credits, 'building', origin);
    buildings[id] = { file, size: [img.w, img.h], origin, ...meta };
  };
  const wallStrip = (p, w, rowsTop, baseRows = 16) => {
    // panel w wide (left quoins + right quoins), coping + `rowsTop` of brick + base
    const wide = w <= 96 ? hcat(p.crop(0, 0, w / 2, 96), p.crop(96 - w / 2, 0, w / 2, 96)) : hcat(p.crop(0, 0, 64, 96), ...Array((w - 128) / 32).fill(p.crop(32, 0, 32, 96)), p.crop(32, 0, 64, 96));
    return vcat(wide.crop(0, 0, w, 8 + rowsTop), wide.crop(0, 96 - baseRows, w, baseRows));
  };
  const roofTriRed = roofs.crop(672, 448, 64, 32);
  { // hut, 2x2
    const w = 64, eave = 4, RW = w + 2 * eave;
    const roof = gableRoof(roofs, { colour: 'brown', pitch: 'shallow', width: RW });
    const roofY = 1;
    const eaveY = Math.max(roof.bottom[eave], roof.bottom[RW - eave - 1]) + 1;
    const wall = wallStrip(beigePanel, w, 26);
    const F = roofY + eaveY + wall.h;
    const img = new Img(RW, F);
    texFill(img, beigePanel.crop(16, 16, 64, 64), (x, y) => x >= eave && x < eave + w && y - roofY > roof.bottom[x] - 2 && y < roofY + eaveY);
    img.drawAll(wall, eave, roofY + eaveY);
    img.drawAll(door12, eave + 16, F - door12.h);
    const loftY = roofY + eaveY - 9;
    img.fillRect(RW / 2 - 3, loftY, 6, 7, ...OUTLINE, 255);
    img.fillRect(RW / 2 - 3, loftY + 7, 6, 1, ...pal('stone', 3), 255);
    img.drawAll(roof.img, 0, roofY);
    img.fillRect(eave, F - 1, w, 1, ...OUTLINE, 255);
    outlineOutside(img, OUTLINE);
    building('hut', img, [derived(WALLS, 'Brick Wall Block Edging', 'beige panel cut to a 64px wall and gable infill'), derived(ROOF, 'Gable Shingle Roof A', 'brown shallow gable cut to 72px'), derived(DOOR12, '12-Panel Door, 15-Panel Door', 'closed door frame'), project('loft opening and sill')], 'derived',
      { kind: 'hut', footprintSize: [2, 2], anchor: [16 + eave, F], sortY: F - 1, footprint: [[0, 0], [1, 0], [0, -1], [1, -1]], door: [eave + 32, F], entrance: [[0, 1], [1, 1]], note: `the roof overhangs ${eave}px on each side: the image starts ${eave}px left of the footprint` });
  }
  { // storehouse, 3x2
    const w = 96, eave = 4, RW = w + 2 * eave;
    const roof = gableRoof(roofs, { colour: 'brown', pitch: 'shallow', width: RW });
    const roofY = 1;
    const eaveY = Math.max(roof.bottom[eave], roof.bottom[RW - eave - 1]) + 1;
    const wall = wallStrip(brownPanel, w, 40);
    const F = roofY + eaveY + wall.h;
    const img = new Img(RW, F);
    texFill(img, brownPanel.crop(16, 16, 64, 64), (x, y) => x >= eave && x < eave + w && y - roofY > roof.bottom[x] - 2 && y < roofY + eaveY);
    img.drawAll(wall, eave, roofY + eaveY);
    img.drawAll(door12, eave + 16, F - door12.h);
    img.drawAll(door12, eave + 48, F - door12.h);
    const loftX = RW / 2 - 7, loftY = roofY + eaveY - 16;
    const planks = [door12.get(2, 8), door12.get(3, 8), door12.get(4, 8)];
    img.fillRect(loftX, loftY, 14, 14, ...OUTLINE, 255);
    for (let x = 0; x < 12; x++) img.fillRect(loftX + 1 + x, loftY + 1, 1, 12, ...planks[x % 3]);
    img.drawAll(roof.img, 0, roofY);
    img.fillRect(eave, F - 1, w, 1, ...OUTLINE, 255);
    outlineOutside(img, OUTLINE);
    building('storehouse', img, [derived(WALLS, 'Brick Wall Block Edging', 'brown panel as a 96px wall and gable infill'), derived(ROOF, 'Gable Shingle Roof A', 'brown shallow gable cut to 104px'), derived(DOOR12, '12-Panel Door, 15-Panel Door', 'two doors side by side and wood colours for the loft door'), project('planked loft door')], 'derived',
      { kind: 'storehouse', footprintSize: [3, 2], anchor: [16 + eave, F], sortY: F - 1, footprint: [[0, 0], [1, 0], [2, 0], [0, -1], [1, -1], [2, -1]], door: [eave + 48, F], entrance: [[1, 1]], note: `the roof overhangs ${eave}px on each side: the image starts ${eave}px left of the footprint` });
  }
  { // market stall, 2x1
    const AWN = 'Structure/Windows/Window Awnings A.png';
    const awning = cropTrim(src(AWN), 256, 14, 32, 40).img;
    const GRAINS = 'Objects/Small Items/Food/Grains, Grasses.png';
    const grains = src(GRAINS);
    const img = new Img(64, 72);
    img.drawAll(postLine, 1, 8); img.drawAll(postLine, 1, 40); img.drawAll(postLine, 53, 8); img.drawAll(postLine, 53, 40);
    img.drawAll(grains.crop(6 * 32, 115, 32, 45), 0, 72 - 45); img.drawAll(grains.crop(8 * 32, 115, 32, 45), 32, 72 - 45);
    img.drawAll(awning, 0, 0); img.drawAll(awning, 32, 0);
    building('market_stall', img, [derived(AWN, 'Window Awnings A', 'two orange awnings as the stall canopy'), derived(GRAINS, 'Grains, Grasses', 'two produce bins as the counter'), derived(FENCE, 'Plain Fence A', 'posts as canopy poles')], 'derived',
      { kind: 'market_stall', footprintSize: [2, 1], anchor: [16, 72], sortY: 71, footprint: [[0, 0], [1, 0]] });
  }
  { // well, 1x1 (project-made shape, LPC textures)
    const img = new Img(32, 56);
    const cx = 16, cy = 42, rx = 12, ry = 5;
    // cylinder side
    texFill(img, greyPanel.crop(16, 10, 32, 24), (x, y) => Math.abs(x - cx) <= rx && y > cy && y <= cy + 8 + Math.round(ry * Math.sqrt(Math.max(0, 1 - ((x - cx) / rx) ** 2))));
    // rim and water
    for (let y = cy - ry; y <= cy + ry; y++) for (let x = cx - rx; x <= cx + rx; x++) {
      const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
      if (d > 1) continue;
      const inner = ((x - cx) / (rx - 3)) ** 2 + ((y - cy) / (ry - 2)) ** 2 <= 1;
      img.set(x, y, ...(inner ? pal('water', y < cy ? 0 : 1) : pal('stone', x < cx - 4 ? 4 : x > cx + 5 ? 2 : 3)), 255);
    }
    // posts, beam, rope, bucket
    for (const px of [5, 25]) for (let y = 15; y <= cy; y++) { img.set(px, y, ...pal('wood', 3), 255); img.set(px + 1, y, ...pal('wood', 2), 255); img.set(px + 2, y, ...pal('wood', 1), 255); }
    for (let x = 5; x <= 27; x++) { img.set(x, 16, ...pal('wood', 3), 255); img.set(x, 17, ...pal('wood', 1), 255); }
    for (let y = 18; y <= 28; y++) img.set(16, y, ...pal('sand', 1), 255);
    for (let y = 29; y <= 33; y++) for (let x = 14; x <= 18; x++) img.set(x, y, ...pal(y === 29 ? 'metal' : 'wood', y === 29 ? 2 : x < 16 ? 3 : 1), 255);
    img.drawAll(roofs.crop(688, 128, 32, 16), 0, 3);
    outlineOutside(img, OUTLINE);
    building('well', img, [project('well: ring, posts, beam, rope and bucket shapes'), derived(WALLS, 'Brick Wall Block Edging', 'brick texture for the well shaft'), derived(ROOF, 'Gable Shingle Roof A', 'top of the small gable as the well roof')], 'project',
      { kind: 'well', footprintSize: [1, 1], anchor: [16, 55], sortY: 54, footprint: [[0, 0]] });
  }

  // ---------- 8. town hall, 4x3 (LPC parts arranged, turret and banners project-made) ----------
  {
    const W4 = 128, eave = 4, RW = W4 + 2 * eave;
    // two storeys: brick body stacked, arched stone windows on the upper floor
    const one = wallStrip(beigePanel, W4, 72, 0);
    const wide = hcat(beigePanel.crop(0, 0, 64, 96), beigePanel.crop(32, 0, 64, 96));
    const wall = vcat(one.crop(0, 0, W4, 80), wide.crop(0, 8, W4, 48), wide.crop(0, 80, W4, 16));
    const WIN = 'Structure/Windows/Stone Windows A.png';
    const winSrc = src(WIN);
    const win = vcat(winSrc.crop(32, 0, 32, 34), winSrc.crop(32, 100, 32, 28));
    for (const wx of [8, 48, 88]) wall.drawAll(win, wx, 12);
    const roof = gableRoof(roofs, { colour: 'red', pitch: 'shallow', width: RW });
    const eaveY = Math.max(roof.bottom[eave], roof.bottom[RW - eave - 1]) + 1;
    const ARCHED = 'Structure/Doors/64x64px Arched Doors/Arched Double Doors A.png';
    const doors = cropTrim(src(ARCHED), 0, 32, 64, 64).img; // closed frame
    const STEPS = 'Structure/Stairs/Short Steps A.png';
    const steps = src(STEPS).crop(64, 64, 96, 24);
    const turretH = 56;
    const roofY = 40, wallY = roofY + eaveY, F = wallY + wall.h;
    const img = new Img(RW, F + 16);
    texFill(img, beigePanel.crop(16, 16, 64, 64), (x, y) => x >= eave && x < eave + W4 && y - roofY > roof.bottom[x] - 2 && y < wallY);
    img.drawAll(wall, eave, wallY);
    img.drawAll(doors, eave + Math.floor((W4 - doors.w) / 2), F - doors.h);
    img.drawAll(steps, eave + 16, F - 8);

    // Match the glass in the arched windows below.
    const glass = win.get(10, 14).slice(0, 3);
    const ring = win.get(9, 10).slice(0, 3);
    const bars = win.get(13, 12).slice(0, 3);
    for (let y = 0; y < 14; y++) for (let x = 0; x < 14; x++) {
      const distance = (x - 6.5) ** 2 + (y - 6.5) ** 2;
      if (distance > 49) continue;
      const colour = distance > 25 ? ring : x === 6 || y === 6 ? bars : glass;
      img.set(RW / 2 - 7 + x, wallY - 20 + y, ...colour, 255);
    }
    // banners either side of the door (project-made)
    const by = F - 62;
    const cloth = new Img(12, 30);
    for (let y = 0; y < cloth.h; y++) for (let x = 0; x < cloth.w; x++) {
      const tail = y >= 24 && Math.abs(x - 5.5) < (y - 23); // swallowtail notch
      if (tail) continue;
      const c = x === 0 || x === 11 || y === 0 ? pal('metal', 3) : y === 24 ? pal('cloth_warm', 1) : pal('cloth_warm', x < 4 ? 3 : x > 8 ? 1 : 2);
      cloth.set(x, y, ...c, 255);
    }
    cloth.fillRect(4, 8, 4, 6, ...pal('highlight', 1), 255);
    const animations = [eave + 10, eave + W4 - 22].map((bx, i) => {
      // The strip's top outline sits immediately below the rod.
      img.fillRect(bx - 1, by - 1, 14, 1, ...pal('wood', 1), 255);
      return flutter(outDir, files, `town_hall_banner_${i + 1}`, cloth, bx, by + 1, true, OUTLINE);
    });
    // bell turret (project-made) on the ridge
    const tx = RW / 2 - 16;
    const turret = new Img(32, turretH);
    texFill(turret, beigePanel.crop(16, 8, 32, 64), (x, y) => x >= 4 && x < 28 && y >= 14);
    for (let y = 18; y < 38; y++) for (let x = 9; x < 23; x++) {
      if (y < 25 && ((x - 15.5) ** 2 + (y - 25) ** 2 > 42)) continue; // arched opening
      turret.set(x, y, ...pal('outline', 1), 255);
    }
    const bell = [pal('sand', 1), pal('wood', 2), pal('sand', 0)];
    for (let y = 24; y < 35; y++) for (let x = 11; x < 21; x++) if (((x - 15.5) / (2 + (y - 24) * 0.3)) ** 2 <= 1) turret.set(x, y, ...(x < 15 ? bell[2] : x < 18 ? bell[0] : bell[1]), 255); // bell
    for (let x = 11; x < 21; x++) turret.set(x, 35, ...bell[1], 255);
    turret.set(16, 36, ...pal('outline', 0), 255);
    for (let y = 38; y < turretH; y += 6) for (let x = 4; x < 28; x++) turret.set(x, y, ...pal('stone', 1), 255); // stone courses
    turret.drawAll(roofTriRed.crop(16, 0, 32, 16), 0, 0);
    img.drawAll(turret, tx, 0);
    img.drawAll(roof.img, 0, roofY);
    for (let x = 0; x < RW; x++) if (img.get(x, img.h - 1)[3]) img.set(x, img.h - 1, ...OUTLINE, 255);
    outlineOutside(img, OUTLINE);
    building('town_hall', img, [
      derived(WALLS, 'Brick Wall Block Edging', 'beige panel widened to 128px'), derived(ROOF, 'Gable Shingle Roof A', 'red shallow gable cut to 136px and small red turret roof'),
      derived(ARCHED, 'Arched Double Doors', 'closed arched doors'), derived(WIN, 'Stone Windows A', 'short arched windows (top and bottom pieces joined)'), derived(STEPS, 'Short Steps A', 'wide steps'),
      project('bell turret, bell, round gable window and banner rods'),
    ], 'derived', {
      kind: 'town_hall', footprintSize: [4, 3], anchor: [16 + eave, F], sortY: F - 1,
      animations,
      footprint: [0, 1, 2, 3].flatMap((x) => [0, -1, -2].map((y) => [x, y])), door: [eave + 64, F], entrance: [[1, 1], [2, 1]],
      note: `the roof overhangs ${eave}px on each side: the image starts ${eave}px left of the footprint; steps hang 16px below the footprint into the entrance row`,
    });
  }

  // ---------- 9. construction site: three stages x 16 masks ----------
  // Each tile draws its share of a timber frame from its 4-neighbour mask (which sides are
  // the site's outer edge), so the pieces tile to any rectangle (or any shape).
  const EL = 48;
  const wood = (s) => pal('wood', s);
  const conPieces = { staked: {}, frame: {}, nearly_done: {} };
  const brickTex = beigePanel.crop(16, 8, 32, 64);
  for (const stage of ['staked', 'frame', 'nearly_done']) for (let m = 0; m < 16; m++) {
    const img = new Img(T, T + EL);
    const iy = (planY, elev) => planY + EL - elev;
    const post = (x, planY, height) => { for (let y = iy(planY, height); y <= iy(planY, 0); y++) { img.set(x, y, ...wood(3), 255); img.set(x + 1, y, ...wood(2), 255); img.set(x + 2, y, ...wood(1), 255); } };
    const hbeam = (x0, x1, planY, elev, th = 3) => { for (let y = iy(planY, elev); y < iy(planY, elev) + th; y++) for (let x = x0; x <= x1; x++) img.set(x, y, ...wood(y === iy(planY, elev) ? 4 : 2), 255); };
    const vbeam = (x, planY0, planY1, elev) => { for (let y = iy(planY0, elev); y <= iy(planY1, elev); y++) { img.set(x, y, ...wood(3), 255); img.set(x + 1, y, ...wood(2), 255); } };
    const xw = m & W ? 0 : 1, xe = m & E ? 31 : 29;
    const nw = !(m & N) || !(m & W), sw = !(m & S) || !(m & W), east = !(m & E);
    if (stage === 'staked') {
      const stake = (x, py) => post(x, py, 9);
      const rope = (x0, x1, py) => { for (let x = x0; x <= x1; x++) img.set(x, iy(py, 6), ...pal('sand', 2), 255); };
      if (!(m & N)) rope(xw, xe, 2);
      if (!(m & S)) rope(xw, xe, 30);
      if (!(m & W)) for (let p = 2; p <= 30; p++) img.set(2, iy(p, 6), ...pal('sand', 2), 255);
      if (east) for (let p = 2; p <= 30; p++) img.set(29, iy(p, 6), ...pal('sand', 2), 255);
      if (nw) stake(1, 2); if (east) stake(28, 2);
      if (sw) stake(1, 30); if (east) stake(28, 30);
    } else {
      // north side (behind), then floor, then south side (in front)
      if (nw) post(1, 2, EL); if (east) post(28, 2, EL);
      if (!(m & N)) hbeam(xw, xe, 2, EL);
      if (!(m & W)) vbeam(1, 2, 30, EL);
      if (east) vbeam(29, 2, 30, EL);
      for (const py of [10, 18, 26]) hbeam(m & W ? 0 : 4, m & E ? 31 : 27, py, 1, 2); // floor joists
      if (stage === 'nearly_done' && !(m & S)) {
        texFill(img, brickTex, (x, y) => x >= (m & W ? 0 : 1) && x <= (m & E ? 31 : 30) && y >= iy(30, 30) && y <= iy(30, 0));
        for (let x = m & W ? 0 : 1; x <= (m & E ? 31 : 30); x++) img.set(x, iy(30, 30), ...pal('stone', 0), 255);
      }
      if (sw) post(1, 30, EL); if (east) post(28, 30, EL);
      if (!(m & S)) hbeam(xw, xe, 30, EL);
      if (stage === 'nearly_done' && !(m & S)) hbeam(m & W ? 0 : 0, 31, 30, 34, 3); // scaffold board
    }
    if (img.isEmpty(0, 0, img.w, img.h)) img.set(16, iy(16, 0), ...wood(1), 255); // interior tile of the staked stage: one peg
    const credits = stage === 'nearly_done' ? [project(`construction ${stage} frame`), derived(WALLS, 'Brick Wall Block Edging', 'brick texture for walls going up')] : [project(`construction ${stage}`)];
    conPieces[stage][m] = sprite(`construction.${stage}.${m}`, img, credits, 'project', { kind: 'construction_site', stage, mask: m, anchor: [16, T + EL], sortY: T + EL - 1, footprint: [] });
  }
  { // materials pile beside the site
    const LUMBER = 'Objects/Small Items/Lumber.png', CRATE = 'Objects/Furniture/Crate.png';
    const img = new Img(48, 44);
    img.drawAll(cropTrim(src(CRATE), 0, 0, 32, 32).img, 20, 12);
    const lum2 = cropTrim(src(LUMBER), 0, 64, 64, 32).img;
    img.drawAll(lum2, 0, 44 - lum2.h);
    sprite('construction.pile', img, [derived(LUMBER, 'Lumber', 'stacked planks'), derived(CRATE, 'Crate', 'crate')], 'derived', { kind: 'construction_site', anchor: [16, 44], sortY: 43, footprint: [[0, 0]] });
  }

  // ---------- 10. young trees: the mature round tree and pine, downscaled ----------
  const TREES = 'Terrain/trees_summer.png';
  const trees = src(TREES);
  const youngTree = (rect, f, id, kind, stage, note) => {
    const mature = cropTrim(trees, ...rect).img;
    const small = downsampleMode(mature, f);
    const t = trim(small).img;
    outlineInside(t, darkestOf(mature));
    return sprite(id, t, [derived(TREES, 'Trees (all seasons)', note)], 'derived', { kind, stage, anchor: [Math.floor(t.w / 2), t.h - 1], sortY: t.h - 1, footprint: kind === 'sapling' ? [] : [[0, 0]] });
  };
  const growth = {
    round: {
      sapling: youngTree([128, 0, 96, 128], 3, 'tree.round_sapling', 'sapling', 'sapling', 'the mature round tree downscaled to a third, most-frequent-colour filter, outline redrawn'),
      young: youngTree([128, 0, 96, 128], 2, 'tree.round_young', 'young_tree', 'young', 'the mature round tree downscaled by half, most-frequent-colour filter, outline redrawn'),
      mature: 'tree.oak_a',
    },
    pine: {
      sapling: youngTree([128, 384, 96, 112], 3, 'tree.pine_sapling', 'sapling', 'sapling', 'the mature pine downscaled to a third, outline redrawn'),
      young: youngTree([128, 384, 96, 112], 2, 'tree.pine_young', 'young_tree', 'young', 'the mature pine downscaled by half, outline redrawn'),
      mature: 'tree.pine_a',
    },
  };

  const connectors = {
    fence_wood: { kind: 'fence', maskBits: { N, E, S, W }, connectsTo: ['fence', 'gate'], pieces: fencePieces },
    wall_stone: { kind: 'wall', maskBits: { N, E, S, W }, connectsTo: ['wall', 'gate'], pieces: wallPieces },
    gate_wood: { kind: 'gate', connectsTo: ['wall', 'fence'], pieces: gatePieces, rule: 'orientation ew if a wall or fence is west or east, else ns; style wall if any connecting neighbour is a wall, else fence' },
    bridge_wood: { kind: 'bridge', pieces: bridge, rule: 'see runtime/town.mjs bridgePieces' },
    construction: { kind: 'construction_site', maskBits: { N, E, S, W }, connectsTo: ['construction_site'], stages: ['staked', 'frame', 'nearly_done'], pieces: conPieces, pile: 'construction.pile' },
  };
  return {
    terrainSets, features, buildings, connectors, growth,
    grounds: {
      road: { underlay: 'dirt', set: 'road' },
      tilled_soil: { underlay: 'dirt', set: 'tilled_soil' },
    },
    waterBanks: { road: 'water_dirt_bank', tilled_soil: 'water_dirt_bank' },
  };
}
