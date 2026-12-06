// Custom-art kit: a master palette measured from the LPC Revised environment
// art, drawing conventions, and worked examples drawn as palette-index grids.
import fs from 'node:fs';
import path from 'node:path';
import { load, Img } from './img.mjs';
import { colourCounts, lum, rgbHex } from './pixel.mjs';
import { gridToRgba } from '../runtime/pixelgrid.mjs';

// Where each ramp is measured. Regions are [file, x, y, w, h] in the LPC Revised folder.
const RAMPS = [
  ['outline', 3, 'darkest colours used for outlines across the sheets below', 'dark'],
  ['grass', 5, [['Terrain/terrain_summer.png', 0, 0, 96, 96], ['Terrain/terrain_summer.png', 96, 32, 96, 64]]],
  ['foliage', 5, [['Terrain/trees_summer.png', 129, 16, 94, 64], ['Terrain/trees_summer.png', 129, 272, 94, 64], ['Terrain/trees_summer.png', 132, 389, 85, 80]]],
  ['wood', 5, [['Structure/Fences/Plain Fence A.png', 0, 0, 160, 128], ['Structure/Bridges/Wood Bridge A - No Rails.png', 0, 16, 128, 64]]],
  ['stone', 5, [['Terrain/Rocks, Grasslands.png', 0, 256, 192, 128], ['Structure/Walls/Brick Wall Block Edging.png', 96, 0, 96, 96]]],
  ['brick', 5, [['Structure/Walls/Brick Wall Block Edging.png', 112, 104, 64, 72], ['Structure/Structures/Brick House B.png', 64, 160, 24, 30]]],
  ['roof', 5, [['Structure/Structures/Brick House A.png', 64, 0, 96, 60]]],
  ['roof_red', 4, [['Structure/Roofing/Gable Shingle Roof A.png', 416, 352, 96, 96]]],
  ['water', 5, [['Terrain/terrain_summer.png', 32, 352, 32, 32], ['Terrain/terrain_summer.png', 0, 736, 96, 96], ['Terrain/terrain_summer.png', 192, 320, 96, 32]]],
  ['sand', 4, [['Terrain/terrain_summer.png', 96, 160, 96, 64], ['Terrain/terrain_summer.png', 288, 160, 96, 96]]],
  ['soil', 4, [['Terrain/terrain_summer.png', 96, 96, 96, 64], ['Terrain/tilled_soil.png', 32, 32, 32, 32]]],
  ['metal', 4, [['Objects/Furniture/Smithing/Anvils.png', 0, 0, 128, 64], ['Objects/Small Items/Tools, Smithing.png', 0, 0, 128, 64]]],
  ['cloth_warm', 4, [['Structure/Windows/Window Awnings A.png', 192, 0, 96, 96]]],
  ['cloth_cool', 4, [['Structure/Windows/Window Awnings A.png', 96, 96, 96, 96]]],
  ['highlight', 3, [['Structure/Windows/Window Awnings A.png', 0, 0, 96, 96], ['Structure/Structures/Brick House A.png', 0, 96, 256, 128]], 'light'],
];
const ALL_SOURCES = () => RAMPS.filter((r) => Array.isArray(r[2]) && !r[3]).flatMap((r) => r[2]);

export function measurePalette(revRoot) {
  const colours = [null];
  const ramps = {};
  const seen = new Set();
  const regions = (list) => list.map(([f, x, y, w, h]) => ({ img: load(path.join(revRoot, f)), x, y, w, h }));
  const close = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 14;
  for (const [name, n, src, special] of RAMPS) {
    let counts;
    if (special) {
      const all = colourCounts(regions(Array.isArray(src) ? src : ALL_SOURCES()));
      counts = all.filter((c) => (special === 'dark' ? lum(c.rgb) < 45 : lum(c.rgb) > 190));
    } else counts = colourCounts(regions(src));
    const pick = [];
    for (const c of counts) {
      if (pick.length >= n) break;
      if (pick.some((p) => close(p, c.rgb))) continue;
      pick.push(c.rgb);
    }
    if (pick.length < Math.min(n, 3)) throw new Error(`palette ramp ${name}: only ${pick.length} distinct colours found`);
    pick.sort((a, b) => lum(a) - lum(b));
    // LPC Revised shares one palette across materials, so a colour may belong to several ramps:
    // it is stored once and each ramp lists the indices it uses.
    const indices = pick.map((p) => {
      const hex = rgbHex(p);
      if (!seen.has(hex)) { colours.push(hex); seen.add(hex); }
      return colours.indexOf(hex);
    });
    ramps[name] = { indices, count: pick.length, colours: pick.map(rgbHex), source: !Array.isArray(src) ? src : src.map((r) => `lpc-revised/${r[0]} @ ${r.slice(1).join(',')}`) };
  }
  return { transparentIndex: 0, colours, ramps, order: RAMPS.map((r) => r[0]), note: 'Measured from LPC Revised environment art: the most frequent distinct colours of each region, ordered dark to light. Index 0 is transparent. Ramps list palette indices; LPC shares colours between materials, so an index can appear in more than one ramp.' };
}

export const CONVENTIONS = {
  tileSize: 32,
  lightFrom: 'upper left: tops and left faces are lit, right faces and undersides one or two ramp steps darker, shadows fall to the lower right',
  outline: {
    thickness: 1,
    colour: 'the darkest colour of the outline ramp around the silhouette; inside the shape, use one ramp step darker than the fill for seams and edges (LPC "selective outline")',
    antiAliasing: 'none: every pixel is a palette colour, fully opaque or fully transparent',
  },
  rampUse: 'shade with 3 to 5 steps of one ramp per material; do not mix in colours from outside the palette',
  overlap: 'objects stand on their footprint and grow upward into the tiles behind them (north). A 1x1 prop is 32 to 64 px tall, a tree 96 to 144 px on a 1x1 base, a one-storey building about one tile taller than its footprint, a tower two or more tiles taller.',
  anchor: 'the sprite pixel placed on the bottom-centre of the footprint\'s bottom-left tile: x = 16 when the image starts at the footprint\'s left edge, y = the image row of the footprint\'s bottom edge (usually the last row)',
  sortLine: 'depth-sort by the footprint\'s bottom edge: sortY = anchor y unless something hangs in front (steps, an awning)',
  canvas: Object.fromEntries([1, 2, 3, 4].flatMap((w) => [1, 2, 3, 4].map((h) => [`${w}x${h}`, {
    width: w * 32,
    flatHeight: h * 32,
    height: h * 32 + 32,
    tallHeight: h * 32 + 64 + (w >= 3 ? 32 : 0),
    note: 'flat: ground-level pieces (rugs, fields); height: props and one-storey buildings; tallHeight: towers and big roofs',
  }]))),
  scale: 'characters are 64x64 frames with feet at about y 61; a villager is about 48 px tall, so a door is 32 to 48 px high',
};

// ---------- worked examples, drawn on palette-index grids ----------
function painter(palette, w, h) {
  const rows = Array.from({ length: h }, () => Array(w).fill(0));
  const P = (ramp, step) => {
    const r = palette.ramps[ramp];
    const s = step < 0 ? r.count + step : step;
    return r.indices[Math.max(0, Math.min(r.count - 1, s))];
  };
  const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < w && y < h) rows[y][x] = v; };
  const rect = (x0, y0, x1, y1, v) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y, typeof v === 'function' ? v(x, y) : v); };
  const ellipse = (cx, cy, rx, ry, v) => { for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) set(x, y, typeof v === 'function' ? v(x, y) : v); };
  const outline = () => {
    const o = P('outline', 0);
    const add = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (rows[y][x]) continue;
      const f = (a, b) => a >= 0 && b >= 0 && a < w && b < h && rows[b][a] && rows[b][a] !== o;
      if (f(x - 1, y) || f(x + 1, y) || f(x, y - 1) || f(x, y + 1)) add.push([x, y]);
    }
    for (const [x, y] of add) rows[y][x] = o;
  };
  return { rows, P, set, rect, ellipse, outline, w, h };
}

export function drawExamples(palette) {
  const ex = [];
  { // flag on a pole, 1x1
    const g = painter(palette, 32, 64);
    g.ellipse(16, 59, 6, 2.5, (x) => g.P('stone', x < 15 ? 3 : x < 19 ? 2 : 1));
    g.rect(15, 10, 15, 58, g.P('wood', 3)); g.rect(16, 10, 16, 58, g.P('wood', 1));
    g.rect(14, 6, 17, 8, (x) => g.P('metal', x < 16 ? -1 : 1));
    for (let y = 11; y <= 22; y++) {
      const wave = Math.round(Math.sin((y - 11) / 2) * 1);
      for (let x = 17; x <= 28 + wave; x++) g.set(x, y, g.P('cloth_warm', y < 14 ? 3 : y > 19 ? 1 : 2));
    }
    g.rect(20, 14, 23, 18, g.P('cloth_cool', 2)); g.rect(21, 15, 22, 17, g.P('highlight', 0));
    g.outline();
    ex.push({ id: 'flag_pole', name: 'Flag on a pole', footprint: [1, 1], anchor: [16, 63], sortY: 63, rows: g.rows });
  }
  { // signpost, 1x1
    const g = painter(palette, 32, 48);
    g.rect(14, 20, 15, 45, g.P('wood', 3)); g.rect(16, 20, 17, 45, g.P('wood', 1));
    g.rect(5, 10, 24, 21, (x, y) => g.P('wood', y === 10 ? 4 : y === 21 ? 1 : x > 21 ? 2 : 3));
    for (let i = 0; i < 6; i++) g.rect(25 + i, 11 + i, 25 + i, 20 - i, g.P('wood', 2)); // arrow tip
    for (const [y, x1] of [[13, 19], [16, 22], [19, 16]]) g.rect(8, y, x1, y, g.P('wood', 0));
    g.rect(13, 44, 18, 45, g.P('soil', 1));
    g.outline();
    ex.push({ id: 'signpost', name: 'Signpost', footprint: [1, 1], anchor: [16, 47], sortY: 47, rows: g.rows });
  }
  { // stone tower, 2x2
    const g = painter(palette, 64, 128);
    const stone = (x, y) => {
      const course = Math.floor((y - 30) / 6);
      const off = course % 2 ? 4 : 0;
      if ((y - 30) % 6 === 5 || (x + off) % 8 === 0) return g.P('stone', 0);
      return g.P('stone', x < 20 ? 4 : x < 40 ? 3 : x < 50 ? 2 : 1);
    };
    g.rect(6, 116, 57, 125, (x, y) => g.P('stone', y === 116 ? 4 : x < 30 ? 2 : 1)); // plinth
    g.rect(10, 30, 53, 117, stone);
    for (let i = 0; i < 6; i++) g.rect(10 + i * 8, 18, 14 + i * 8, 29, (x) => g.P('stone', x < 30 ? 4 : 2)); // merlons
    g.rect(10, 26, 53, 29, (x) => g.P('stone', x < 30 ? 4 : 3));
    g.rect(12, 23, 51, 25, g.P('stone', 0)); // the walk behind the parapet
    for (const [x, y] of [[23, 52], [39, 52], [31, 76]]) { g.rect(x, y, x + 1, y + 9, g.P('outline', 1)); g.set(x, y - 1, g.P('outline', 1)); }
    g.rect(26, 100, 37, 117, (x, y) => (y < 103 && (x < 28 || x > 35)) ? stone(x, y) : g.P('wood', x < 31 ? 2 : 1)); // door
    for (let y = 103; y <= 117; y += 4) g.rect(27, y, 36, y, g.P('wood', 0));
    g.set(34, 110, g.P('metal', -1));
    g.rect(18, 4, 18, 18, g.P('wood', 1)); g.rect(19, 5, 26, 10, (x, y) => g.P('cloth_warm', y < 7 ? 3 : 2)); // banner
    g.outline();
    ex.push({ id: 'stone_tower', name: 'Stone tower', footprint: [2, 2], anchor: [16, 127], sortY: 127, rows: g.rows });
  }
  { // market cart, 2x1
    const g = painter(palette, 64, 48);
    g.rect(48, 27, 62, 28, g.P('wood', 2)); // shafts
    g.rect(48, 31, 60, 32, g.P('wood', 1));
    g.rect(6, 20, 50, 35, (x, y) => (y === 20 ? g.P('wood', 4) : (y - 20) % 5 === 0 ? g.P('wood', 0) : g.P('wood', x < 20 ? 3 : x < 40 ? 2 : 1)));
    const fruit = [[12, 17, 'cloth_warm'], [18, 16, 'cloth_warm'], [24, 17, 'foliage'], [30, 16, 'cloth_warm'], [36, 17, 'foliage'], [42, 16, 'cloth_warm'], [15, 13, 'foliage'], [27, 13, 'cloth_warm'], [39, 13, 'foliage']];
    for (const [x, y, r] of fruit) g.ellipse(x, y, 3.2, 3, (px, py) => g.P(r, px < x && py < y ? -1 : px > x ? 1 : 2));
    g.ellipse(18, 38, 8, 8, (x, y) => ((x - 18) ** 2 + (y - 38) ** 2 < 30 ? (x === 18 || y === 38 ? g.P('wood', 1) : 0) : g.P('wood', x < 18 ? 2 : 1)));
    g.rect(17, 37, 19, 39, g.P('metal', 2));
    g.outline();
    ex.push({ id: 'market_cart', name: 'Market cart', footprint: [2, 1], anchor: [16, 47], sortY: 47, rows: g.rows });
  }
  return ex;
}

// Write PNG + grid JSON for each example; returns manifest entries.
export function writeExamples(palette, outDir, files, projectCredit) {
  const entries = {};
  for (const e of drawExamples(palette)) {
    const grid = { id: e.id, name: e.name, footprint: e.footprint, width: e.rows[0].length, height: e.rows.length, anchor: e.anchor, sortY: e.sortY, transparentIndex: 0, palette: 'manifest.customArt.palette', rows: e.rows };
    const png = `custom-art/examples/${e.id}.png`;
    const json = `custom-art/examples/${e.id}.json`;
    const px = gridToRgba(grid, palette);
    new Img(px.width, px.height, Buffer.from(px.data)).save(path.join(outDir, png));
    fs.writeFileSync(path.join(outDir, json), JSON.stringify({ ...grid, rows: undefined }, null, 1).replace(/\n}$/, `,\n "rows": [\n${e.rows.map((r) => `  [${r.join(',')}]`).join(',\n')}\n ]\n}`));
    files[png] = { kind: 'custom-art-example', credits: [{ ...projectCredit, sources: [`drawn in code: tools/asset-pipeline/lib/kit.mjs (${e.id})`] }] };
    entries[e.id] = { name: e.name, file: png, grid: json, footprint: e.footprint, size: [grid.width, grid.height], anchor: e.anchor, sortY: e.sortY };
  }
  return entries;
}
