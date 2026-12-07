// Import terrain, world features, buildings, props and effects from LPC Revised.
// Coordinates were read off the sheets with inspect.mjs / components.mjs and are
// checked here: a crop that comes out empty, or a sheet of an unexpected size, fails.
import fs from 'node:fs';
import path from 'node:path';
import { Img, load } from './img.mjs';
import { parseCredits } from './revised.mjs';
import { buildGhost } from './ghost.mjs';
import { buildWaterShimmer } from './water-shimmer.mjs';
import { normaliseLicence } from '../runtime/licences.mjs';

const REPO = 'https://github.com/ElizaWy/LPC';
const T = 32;

// Credit for an LPC Revised file from the entry named `entry` in the Credits.txt beside it
// (exact name match required). Shared by every importer of LPC Revised art.
export function makeRevisedCredit(revRoot) {
  const root = path.resolve(revRoot);
  const creditCache = new Map();
  return function credit(rel, entry) {
    // nearest Credits.txt: beside the file, else in the closest parent folder inside the pack
    let dir = path.dirname(path.join(root, rel));
    while (!fs.existsSync(path.join(dir, 'Credits.txt')) && dir.length > root.length) dir = path.dirname(dir);
    const f = path.join(dir, 'Credits.txt');
    if (!creditCache.has(f)) {
      if (!fs.existsSync(f) || dir === root) throw new Error(`no Credits.txt for ${rel}`);
      creditCache.set(f, parseCredits(f));
    }
    const e = creditCache.get(f).find((x) => x.name === entry);
    if (!e) throw new Error(`${rel}: no entry "${entry}" in ${path.relative(root, f)}`);
    const lic = normaliseLicence(e.licence.replace(/\s*\(.*\)\s*$/, ''));
    if (!lic) throw new Error(`${rel}: licence "${e.licence}" not allowed`);
    const authors = e.artists.split(/,(?![^()]*\))/).map((s) => s.trim()).filter(Boolean);
    if (!authors.length) throw new Error(`${rel}: entry "${entry}" lists no artist`);
    return {
      source: `lpc-revised/${rel}`,
      authors,
      licensesOffered: [e.licence],
      usedUnder: [lic],
      urls: e.sources.length ? [...e.sources, REPO] : [REPO],
      notes: [e.details, `credit entry "${entry}" in ${path.relative(root, f).replace(/\\/g, '/')}`].filter(Boolean).join(' / '),
    };
  };
}

export function buildWorld(revRoot, outDir, files, palette) {
  const root = path.resolve(revRoot);
  const credit = makeRevisedCredit(root);

  function sheet(rel, w, h) {
    const img = load(path.join(root, rel));
    if (img.w !== w || img.h !== h) throw new Error(`${rel} is ${img.w}x${img.h}, expected ${w}x${h}`);
    return img;
  }
  function save(img, outRel, srcRel, entry, kind) {
    if (img.isEmpty(0, 0, img.w, img.h)) throw new Error(`${outRel}: empty image`);
    img.save(path.join(outDir, outRel));
    files[outRel] = { kind, credits: [credit(srcRel, entry)] };
    return outRel;
  }
  function trim(img, x, y, w, h) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++)
      if (img.data[img.idx(x + xx, y + yy) + 3] > 8) { x0 = Math.min(x0, xx); y0 = Math.min(y0, yy); x1 = Math.max(x1, xx); y1 = Math.max(y1, yy); }
    if (x1 < 0) throw new Error(`empty crop ${x},${y},${w},${h}`);
    return { img: img.crop(x + x0, y + y0, x1 - x0 + 1, y1 - y0 + 1), x: x + x0, y: y + y0 };
  }

  // ---------- terrain ----------
  const terrainRel = 'Terrain/terrain_summer.png';
  sheet(terrainRel, 512, 832);
  const terrainFile = 'world/terrain/terrain_summer.png';
  fs.mkdirSync(path.join(outDir, 'world/terrain'), { recursive: true });
  fs.copyFileSync(path.join(root, terrainRel), path.join(outDir, terrainFile));
  files[terrainFile] = { kind: 'terrain', credits: [credit(terrainRel, 'Terrain (all seasons)')] };
  const wildRel = 'Terrain/wildflowers_summer.png';
  const wild = sheet(wildRel, 144, 160);
  const decalFiles = [];
  for (let r = 0; r < 10; r++) for (let c = 0; c < 9; c += 2) {
    const t = trim(wild, c * 16, r * 16, 16, 16);
    // keep 16x16 cells so decals align to quarter tiles
    decalFiles.push(save(wild.crop(c * 16, r * 16, 16, 16), `world/terrain/decals/wildflower_${r}_${c}.png`, wildRel, 'Wildflowers', 'decal'));
    void t;
  }
  const rocksRel = 'Terrain/Rocks, Grasslands.png';
  const rocks = sheet(rocksRel, 192, 384);
  const pebbleDecals = [[163, 77, 27, 14], [170, 108, 15, 8], [163, 333, 27, 14], [170, 364, 15, 8]].map(([x, y, w, h], i) =>
    save(trim(rocks, x, y, w, h).img, `world/terrain/decals/pebbles_${i}.png`, rocksRel, 'Rocks', 'decal'));

  const terrain = {
    sheet: terrainFile,
    tileSize: T,
    note: 'Tile coordinates are in 32px tiles of the sheet. See README.md "Terrain" for the layering rules.',
    sets: {
      grass: { blob: [0, 0], inner: [0, 6], fills: [[1, 1], [3, 1], [4, 1], [5, 1], [3, 2], [4, 2], [5, 2]], fillWeights: [9, 1, 1, 1, 1, 1, 1], outside: 'transparent' },
      sand: { blob: [9, 0], inner: [9, 3], fills: [[10, 1]], outside: 'dirt (baked in)' },
      wet_sand: { blob: [9, 5], inner: [9, 8], fills: [[10, 6]], outside: 'dry sand (baked in)', note: 'darker sand along water, matches the sand bank of water_sand_bank' },
      water_grass_bank: { blob: [0, 10], inner: [0, 13], fills: [[1, 11]], outside: 'grass (baked in)' },
      water_dirt_bank: { blob: [6, 10], inner: [6, 13], fills: [[1, 11]], outside: 'dirt (baked in)', note: 'blob centre tile is transparent; use the water fill' },
      water_sand_bank: { blob: [0, 20], inner: [3, 20], fills: [[1, 21]], outside: 'sand (baked in)' },
      deep_water: { blob: [0, 23], inner: [3, 23], fills: [[1, 24]], outside: 'shallow water (baked in)' },
    },
    fills: {
      dirt: [[3, 3], [4, 3], [5, 3], [3, 4], [4, 4], [5, 4]],
      sand: [[10, 1]],
    },
    grounds: {
      grass: { underlay: 'dirt', set: 'grass' },
      meadow: { underlay: 'dirt', set: 'grass', decals: { files: decalFiles, perTile: 0.6 }, standIn: 'no meadow tile: grass plus wildflower decals' },
      dirt: { underlay: 'dirt' },
      sand: { underlay: 'dirt', set: 'sand' },
      stone: { underlay: 'dirt', decals: { files: pebbleDecals, perTile: 0.8 }, standIn: 'no outdoor stone ground in LPC Revised: dirt plus pebble decals' },
      dry_bed: { underlay: 'dirt', set: 'sand', standIn: 'no dry stream bed: the pebbly sand-on-dirt edge is the closest look; not a sim ground kind, offered for a renderer that remembers where water was' },
    },
    waterBanks: { grass: 'water_grass_bank', meadow: 'water_grass_bank', dirt: 'water_dirt_bank', stone: 'water_dirt_bank', dry_bed: 'water_dirt_bank', sand: 'water_sand_bank' },
    layers: [
      'All set layers use corner-based (dual grid) tiles: display tile (i, j) sits on the corners of cells (i-1..i, j-1..j), half a tile up and left of cell (i, j), and is chosen by which of its four corner cells are in the region (16 cases, manifest.autotile.dualTable). Region edges fall between cell centres, so one-cell streams and single patches work. Reference: runtime/terrain.mjs.',
      '1 underlay: per cell, a fill of the underlay of its ground (dirt fills)',
      '2 sand: sand cells, bare ground on a sandy shore, grass/meadow cells touching sand, and water cells (land never draws an edge toward water); tiles wholly under water skipped',
      '3 wet_sand: beach cells next to water, plus water cells; only on tiles that are all sand underneath',
      '4 water: depth >= 1; one bank set per display tile, chosen from its dry corner cells: sand bank if any is sandy, else dirt bank for dirt, stone, road or tilled soil, else grass bank (terrain.waterBanks)',
      '5 deep_water: cells of depth >= 2 whose 8 neighbours all hold water',
      '6 grass: dry grass and meadow cells, drawn over the banks; diagonal pairs drawn "separate" so water stays connected',
      '6a road: dry road cells, cobbles with a kerb over the grass; edges fall on cell boundaries (a one-cell road is a full tile wide)',
      '6b tilled_soil: dry tilled cells, furrowed soil over the grass',
      '7 decals: meadow flowers and stone pebbles, at most one per cell, never on or next to water',
    ],
  };

  // ---------- features ----------
  const features = {};
  const sprite = (id, rel, entry, rect, meta) => {
    const src = load(path.join(root, rel));
    const t = trim(src, ...rect);
    const file = save(t.img, `world/features/${id}.png`, rel, entry, 'feature');
    const anchor = meta.anchor || [Math.floor(t.img.w / 2), t.img.h - 2];
    features[id] = { file, size: [t.img.w, t.img.h], anchor, sortY: meta.sortY ?? anchor[1], footprint: meta.footprint ?? [[0, 0]], sourceRect: [t.x, t.y, t.img.w, t.img.h], ...meta, anchor };
  };
  const trees = 'Terrain/trees_summer.png';
  sheet(trees, 512, 576);
  const plants = 'Terrain/plants_summer.png';
  sheet(plants, 512, 160);
  const flowersRel = 'Terrain/flowers.png';
  sheet(flowersRel, 352, 160);
  const TREE = 'Trees (all seasons)';
  const PLANT = 'Plants (all seasons)';
  sprite('tree.round_a', trees, TREE, [128, 0, 96, 128], { kind: 'tree', stage: 'mature', anchor: [47, 90] });
  sprite('tree.round_b', trees, TREE, [224, 0, 96, 128], { kind: 'tree', stage: 'mature', anchor: [47, 94] });
  sprite('tree.tall', trees, TREE, [320, 0, 96, 144], { kind: 'tree', stage: 'mature', anchor: [47, 121] });
  sprite('tree.pine', trees, TREE, [128, 384, 96, 112], { kind: 'tree', stage: 'mature', anchor: [42, 100] });
  sprite('tree.pine_tall', trees, TREE, [416, 352, 96, 144], { kind: 'tree', stage: 'mature', anchor: [42, 132] });
  sprite('tree.bare', trees, TREE, [0, 272, 96, 128], { kind: 'tree', stage: 'mature', note: 'leafless tree (winter or dead)', anchor: [45, 119] });
  sprite('tree.young_pine', trees, TREE, [320, 416, 96, 96], { kind: 'young_tree', stage: 'young', standIn: 'small pine without trunk; no young form of the round trees exists' });
  sprite('tree.young_cypress', plants, PLANT, [64, 64, 32, 64], { kind: 'young_tree', stage: 'young', standIn: 'narrow evergreen shrub from plants_summer; reads as a young tree next to mature ones' });
  sprite('tree.sapling', plants, PLANT, [192, 0, 32, 32], { kind: 'sapling', stage: 'sapling', standIn: 'small dark shrub; there is no sapling sprite' });
  sprite('tree.sapling_leafy', plants, PLANT, [160, 0, 32, 32], { kind: 'sapling', stage: 'sapling', standIn: 'leafy sprout plant; there is no sapling sprite' });
  sprite('tree.stump', trees, TREE, [16, 432, 64, 40], { kind: 'stump' });
  sprite('tree.trunk', trees, TREE, [32, 488, 32, 72], { kind: 'decoration', note: 'upright trunk section; no fallen log exists' });
  sprite('shadow.tree', trees, TREE, [0, 80, 96, 48], { kind: 'shadow', note: 'translucent ground shadow, draw under a tree before sorting', footprint: [] });
  sprite('rock.large', rocksRel, 'Rocks', [130, 3, 59, 54], { kind: 'rock', size: 'large' });
  sprite('rock.boulder', rocksRel, 'Rocks', [0, 0, 64, 91], { kind: 'rock', size: 'huge', footprint: [[0, 0]], note: 'two tiles wide visually; blocks its origin tile' });
  sprite('rock.medium', rocksRel, 'Rocks', [128, 96, 32, 30], { kind: 'rock', size: 'medium' });
  sprite('rock.small', rocksRel, 'Rocks', [129, 71, 29, 24], { kind: 'rock', size: 'small' });
  sprite('rock.large_grey', rocksRel, 'Rocks', [130, 259, 59, 54], { kind: 'rock', size: 'large' });
  sprite('rock.medium_grey', rocksRel, 'Rocks', [128, 352, 32, 30], { kind: 'rock', size: 'medium' });
  sprite('rock.pebbles', rocksRel, 'Rocks', [163, 77, 27, 14], { kind: 'pebbles', footprint: [] });
  sprite('rock.pebbles_grey', rocksRel, 'Rocks', [163, 333, 27, 14], { kind: 'pebbles', footprint: [] });
  sprite('bush.round', plants, PLANT, [0, 0, 32, 32], { kind: 'bush', note: 'plain leafy bush' });
  sprite('bush.berry', flowersRel, 'Flowers', [64, 0, 32, 32], { kind: 'bush', standIn: 'red-flowered rose bush stands in for a berry bush' });
  sprite('bush.bare', flowersRel, 'Flowers', [288, 0, 32, 32], { kind: 'bare_bush', standIn: 'non-flowering version of the rose bush' });
  sprite('plant.fern', plants, PLANT, [160, 64, 96, 64], { kind: 'decoration', footprint: [] });
  for (const [i, c] of [0, 1, 3, 5, 6, 8].entries())
    sprite(`flowers.${i}`, flowersRel, 'Flowers', [c * 32, 96, 32, 32], { kind: 'flowers', footprint: [] });
  sprite('plant.tall_grass', plants, PLANT, [256, 16, 32, 44], { kind: 'decoration', footprint: [] });
  sprite('plant.reeds', plants, PLANT, [352, 0, 32, 64], { kind: 'decoration', placeOn: 'water edge', footprint: [] });
  sprite('plant.cattail', plants, PLANT, [448, 64, 32, 32], { kind: 'decoration', placeOn: 'water', footprint: [] });
  sprite('plant.lily_pad', plants, PLANT, [384, 64, 32, 32], { kind: 'decoration', placeOn: 'water', footprint: [] });
  sprite('plant.lily_pad_small', plants, PLANT, [384, 96, 32, 32], { kind: 'decoration', placeOn: 'water', footprint: [] });
  sprite('dam.planks', 'Structure/Bridges/Wood Bridge A - No Rails.png', 'Wood Bridge A (rails, no rails)', [32, 32, 32, 32],
    { kind: 'dam', placeOn: 'water', footprint: [[0, 0]], anchor: [16, 30], standIn: 'a 32x32 cut of the flat plank bridge deck; no dam sprite exists. Walkable like the sim dam.' });

  // ---------- effects ----------
  const effects = {};
  const strip = (id, rel, entry, w, h, frames, note) => {
    sheet(rel, w, h);
    const file = `world/effects/${id}.png`;
    fs.mkdirSync(path.dirname(path.join(outDir, file)), { recursive: true });
    fs.copyFileSync(path.join(root, rel), path.join(outDir, file));
    files[file] = { kind: 'effect', credits: [credit(rel, entry)] };
    effects[id] = { file, frameSize: [w / frames, h], frames, note };
  };
  // Each ring is 64px wide (measured: the ripple's two rings centre at x 32 and 96, the splash's
  // six stages at x 32, 96, ... 352), so the strips are 2 and 6 frames of 64x32, centred on the
  // point of impact: draw frame i at (x - 32, y - 16) for a ring centred on (x, y).
  strip('water_ripple', 'FX/WaterRipple.png', 'Water Ripple', 128, 32, 2, 'ripple ring on water (fishing line, rain); front part; 2 frames of 64x32');
  strip('water_ripple_back', 'FX/WaterRipple_Back.png', 'Water Ripple', 128, 32, 2, 'back part of the ripple, draw behind an object in the water; 2 frames of 64x32');
  strip('splash', 'FX/Splash.png', 'Splash', 384, 32, 6, 'splash, front part; 6 frames of 64x32');
  strip('splash_back', 'FX/Splash_Back.png', 'Splash', 384, 32, 6, 'splash, back part; 6 frames of 64x32');
  Object.assign(effects, buildWaterShimmer(outDir, files, palette));
  effects.subagent_ghost = buildGhost(outDir, files, palette);
  features['spring'] = { kind: 'spring', effect: 'water_ripple', placeOn: 'water', footprint: [[0, 0]], standIn: 'no spring sprite: play the water_ripple effect on a water tile' };

  // ---------- buildings ----------
  const buildings = {};
  const building = (id, rel, entry, w, h, meta) => {
    const img = sheet(rel, w, h);
    const file = save(img, `world/buildings/${id}.png`, rel, entry, 'building');
    buildings[id] = { file, size: [w, h], ...meta };
  };
  building('house.brick_large', 'Structure/Structures/Brick House A.png', 'Brick House A', 256, 224, {
    standIn: 'town hall stand-in: the largest house in LPC Revised; there is no civic building',
    // origin tile = the walkable tile in front of the steps; offsets in tiles
    anchor: [80, 224], sortY: 192, entrance: [0, 0],
    footprint: tiles(-1, 4, -4, -1).filter(([x, y]) => !(y === -1 && x >= 3)),
  });
  building('house.brick_small', 'Structure/Structures/Brick House B.png', 'Brick House B', 192, 192, {
    anchor: [112, 224], sortY: 192, entrance: [0, 0], footprint: tiles(-2, 1, -4, -1),
  });

  // ---------- props ----------
  const props = {};
  const prop = (id, rel, entry, rect, meta) => {
    const src = load(path.join(root, rel));
    const t = trim(src, ...rect);
    const file = save(t.img, `world/props/${id}.png`, rel, entry, 'prop');
    const anchor = meta.anchor || [Math.floor(t.img.w / 2), t.img.h - 2];
    props[id] = { file, size: [t.img.w, t.img.h], sortY: meta.sortY ?? anchor[1], footprint: meta.footprint ?? [[0, 0]], ...meta, anchor };
  };
  prop('lamp_post', 'Objects/Furniture/Lighting, Outdoors.png', 'Lighting, Outdoors', [0, 0, 32, 96], {});
  prop('barrel', 'Objects/Furniture/Barrel.png', 'Barrel', [0, 0, 32, 64], {});
  prop('barrels', 'Objects/Furniture/Barrel.png', 'Barrel', [96, 0, 64, 64], { footprint: [[0, 0], [1, 0]], anchor: [24, 59] });
  prop('crate', 'Objects/Furniture/Crate.png', 'Crate', [0, 0, 32, 32], {});
  prop('sawhorse', 'Objects/Furniture/Sawhorse.png', 'Sawhorse', [0, 0, 32, 48], {});
  prop('lumber_stack', 'Objects/Small Items/Lumber.png', 'Lumber', [0, 64, 64, 32], { footprint: [[0, 0], [1, 0]], anchor: [16, 26] });
  prop('plank', 'Objects/Small Items/Lumber.png', 'Lumber', [192, 64, 64, 32], { footprint: [] });
  prop('workbench_carpentry', 'Objects/Furniture/Workbench, Carpentry.png', 'Workbench, Carpentry', [0, 0, 128, 64], { footprint: [[-1, 0], [0, 0], [1, 0]] });
  prop('workbench_smith', 'Objects/Furniture/Smithing/Workbench, Smith.png', 'Workbench, Smith', [0, 0, 64, 64], { footprint: [[0, 0], [1, 0]], anchor: [16, 60] });
  prop('anvil', 'Objects/Furniture/Smithing/Anvils.png', 'Anvil', [64, 0, 64, 32], {});
  // fence: horizontal run = left end, middle (repeat), right end; plus a post
  const FENCE = 'Structure/Fences/Plain Fence A.png';
  sheet(FENCE, 160, 128);
  for (const [id, x, y] of [['fence.h_left', 0, 64], ['fence.h_middle', 32, 64], ['fence.h_right', 64, 64], ['fence.v_top', 96, 0], ['fence.v_middle', 96, 32], ['fence.v_bottom', 96, 96], ['fence.post', 128, 96]]) {
    const img = load(path.join(root, FENCE)).crop(x, y, 32, 32);
    const file = save(img, `world/props/${id}.png`, FENCE, 'Plain Fence A', 'prop');
    props[id] = { file, size: [32, 32], anchor: [16, 30], sortY: 30, footprint: [[0, 0]], tile: true, sourceRect: [x, y, 32, 32] };
  }
  // bridge, east-west over a stream: back = deck + far rail (draw before villagers),
  // front = near rail (draw after villagers on the bridge). Proven to rebuild the railed sprite.
  const bridge = splitBridge(root);
  const bb = save(bridge.back, 'world/props/bridge_ew.back.png', 'Structure/Bridges/Wood Bridge A - Rails.png', 'Wood Bridge A (rails, no rails)', 'prop');
  files[bb].credits.push(credit('Structure/Bridges/Wood Bridge A - No Rails.png', 'Wood Bridge A (rails, no rails)'));
  const bf = save(bridge.front, 'world/props/bridge_ew.front.png', 'Structure/Bridges/Wood Bridge A - Rails.png', 'Wood Bridge A (rails, no rails)', 'prop');
  props.bridge_ew = {
    layers: { back: bb, front: bf }, size: [bridge.back.w, bridge.back.h],
    spansTiles: 3, anchor: [48, bridge.back.h], footprint: [], walkable: true,
    note: 'Spans 3 tiles east-west, deck bottom on the anchor. Draw "back" with the ground, villagers, then "front" over villagers standing on it.',
    proof: bridge.proof,
  };

  return { repo: REPO, terrain, features, buildings, props, effects };
}

function tiles(x0, x1, y0, y1) {
  const out = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push([x, y]);
  return out;
}

// The railed arched bridge = no-rails deck + far rail + near rail. Find where each
// piece sits in the railed sprite by exact pixel matching, then split.
export function splitBridge(root) {
  const railed = load(path.join(root, 'Structure/Bridges/Wood Bridge A - Rails.png'));
  const full = railed.crop(128, 0, 96, 96);
  const backRail = railed.crop(224, 0, 96, 48);
  const frontRail = railed.crop(224, 48, 96, 48);
  const deck = load(path.join(root, 'Structure/Bridges/Wood Bridge A - No Rails.png')).crop(128, 0, 96, 96);
  const front = new Img(96, 96);
  // the near rail is the topmost layer: find the offset where all its opaque pixels equal the railed sprite
  let best = null;
  for (let oy = -48; oy <= 96; oy++) for (let ox = -8; ox <= 8; ox++) {
    let ok = 0, bad = 0;
    for (let y = 0; y < 48; y++) for (let x = 0; x < 96; x++) {
      const i = frontRail.idx(x, y);
      if (frontRail.data[i + 3] < 255) continue;
      const fx = x + ox, fy = y + oy;
      if (fx < 0 || fy < 0 || fx >= 96 || fy >= 96) { bad++; continue; }
      const j = full.idx(fx, fy);
      if (full.data[j] === frontRail.data[i] && full.data[j + 1] === frontRail.data[i + 1] && full.data[j + 2] === frontRail.data[i + 2] && full.data[j + 3] === 255) ok++; else bad++;
    }
    if (!bad && ok && (!best || ok > best.ok)) best = { ox, oy, ok };
  }
  if (!best) throw new Error('bridge: near rail not found in the railed sprite');
  front.draw(frontRail, 0, 0, 96, 48, best.ox, best.oy);
  // back = railed sprite with the near rail's opaque pixels removed (pixels under it are re-drawn from the deck/far rail if they match)
  const back = full.clone();
  for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) if (front.data[front.idx(x, y) + 3] === 255) back.data[back.idx(x, y) + 3] = 0;
  // fill holes left behind the near rail from the no-rails deck where the deck is shifted into place
  let deckOff = null;
  for (let oy = 0; oy <= 48 && !deckOff; oy++) {
    let ok = 0, bad = 0;
    for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) {
      const i = deck.idx(x, y);
      if (deck.data[i + 3] < 255 || y + oy >= 96) continue;
      const j = back.idx(x, y + oy);
      if (back.data[j + 3] === 0 || front.data[front.idx(x, y + oy) + 3] === 255) continue;
      if (back.data[j] === deck.data[i] && back.data[j + 1] === deck.data[i + 1] && back.data[j + 2] === deck.data[i + 2]) ok++; else bad++;
    }
    if (ok > 500 && bad < ok * 0.25) deckOff = { oy, ok, bad };
  }
  let filled = 0;
  if (deckOff) {
    for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) {
      const yy = y + deckOff.oy;
      if (yy >= 96) continue;
      const j = back.idx(x, yy), i = deck.idx(x, y);
      if (back.data[j + 3] === 0 && front.data[front.idx(x, yy) + 3] === 255 && deck.data[i + 3]) {
        back.data[j] = deck.data[i]; back.data[j + 1] = deck.data[i + 1]; back.data[j + 2] = deck.data[i + 2]; back.data[j + 3] = deck.data[i + 3];
        filled++;
      }
    }
  }
  // proof: back + front must reproduce the railed sprite wherever the near rail is opaque or absent
  const re = back.clone();
  re.drawAll(front, 0, 0);
  let diff = 0;
  for (let i = 0; i < re.data.length; i += 4) {
    if (full.data[i + 3] !== re.data[i + 3] || (full.data[i + 3] && (full.data[i] !== re.data[i] || full.data[i + 1] !== re.data[i + 1] || full.data[i + 2] !== re.data[i + 2]))) diff++;
  }
  if (diff) throw new Error(`bridge split does not rebuild the railed sprite (${diff} pixels differ)`);
  const tb = trimBox(back);
  return {
    back: back.crop(...tb), front: front.crop(...tb),
    proof: `back+front equals the railed sprite pixel for pixel; near rail found at offset ${best.ox},${best.oy}; ${filled} pixels behind the near rail filled from the no-rails deck (offset ${deckOff ? deckOff.oy : 'n/a'})`,
  };
}
function trimBox(img) {
  let x0 = img.w, y0 = img.h, x1 = -1, y1 = -1;
  for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if (img.data[img.idx(x, y) + 3]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}
