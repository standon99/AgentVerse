import fs from 'node:fs';
import path from 'node:path';
import { Img, load } from './img.mjs';
import { colourCounts, hexRgb, lum, outlineOutside, texFill } from './pixel.mjs';
import { gableRoof } from './roofs.mjs';
import { makeRevisedCredit } from './build-world.mjs';
import { chimneySmoke } from './building-animations.mjs';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';

const ROOF = 'Structure/Roofing/Gable Shingle Roof A.png';
const STONE = 'Structure/Walls/Jagged Stone Walls.png';
const PLASTER = 'Structure/Walls/Grainy Plain Wall.png';
const WINDOWS = 'Structure/Structures/Brick House A.png';
const DOORS = 'Structure/Doors/32x48px Doors/12 Panel Door A.png';

export function buildHomes(root, outDir, files, palette) {
  const src = (file) => load(path.join(root, file));
  const credit = makeRevisedCredit(path.resolve(root));
  const pal = (ramp, index) => hexRgb(palette.ramps[ramp].colours[index]);
  const ink = pal('outline', 0);
  const stone = src(STONE).crop(0, 8, 96, 80);
  const plaster = src(PLASTER).crop(0, 104, 96, 80);
  const roofSheet = src(ROOF);
  const window = src(WINDOWS).crop(116, 129, 24, 28);
  const litWindow = window.clone().mapColors((rgb) => {
    const light = lum(rgb);
    if (light < 16) return pal('sand', 1);
    if (light < 56) return pal('wood', 2);
    return rgb;
  });
  const doorPanel = src(DOORS).crop(672, 112, 32, 48);
  const smoke = chimneySmoke(outDir, files, pal);
  const buildings = {};
  const master = JSON.parse(fs.readFileSync(path.join(root, '_ Palette', 'palette.json'), 'utf8'))
    .map(({ r, g, b }) => [r, g, b].map((value) => Math.round(value * 255)));
  const colours = new Map(master.map((rgb) => [rgb.join(','), rgb]));
  const snap = (rgb) => {
    const key = rgb.join(',');
    if (!colours.has(key)) {
      let best = Infinity;
      for (const candidate of master) {
        const distance = candidate.reduce((sum, value, index) => sum + (value - rgb[index]) ** 2, 0);
        if (distance < best) {
          best = distance;
          colours.set(key, candidate);
        }
      }
    }
    return colours.get(key);
  };
  const rect = (img, x, y, width, height, colour) => img.fillRect(x, y, width, height, ...colour);
  const texture = (img, tile, x, y, width, height) =>
    texFill(img, tile, (px, py) => px >= x && px < x + width && py >= y && py < y + height, -x, -y);
  const recolour = (img, ramp) => {
    const source = colourCounts([{ img }]).sort((a, b) => lum(a.rgb) - lum(b.rgb));
    const lookup = new Map(source.map(({ rgb }, index) =>
      [rgb.join(','), ramp[Math.round(index * (ramp.length - 1) / Math.max(1, source.length - 1))]]));
    return img.clone().mapColors((rgb) => lookup.get(rgb.join(',')));
  };
  const warmStone = recolour(stone, ['#595e70', '#867e7f', '#958080', '#af9b8f', '#c4b499', '#e3d4af'].map(hexRgb));
  const foundation = recolour(stone, [pal('outline', 1), pal('stone', 0), pal('stone', 1), pal('stone', 2)]);
  const straw = ['#40361d', '#61482c', '#825b37', '#a2794b', '#bb944f', '#d0ab62', '#e4c779', '#eecc8c'].map(hexRgb);
  const oak = [1, 2, 3, 4].map((step) => pal('wood', step));

  function save(id, img, width, depth, eave, door, entrances, credits, chimney) {
    outlineOutside(img, ink);
    img.mapColors(snap);
    for (let index = 3; index < img.data.length; index += 4) img.data[index] = img.data[index] >= 128 ? 255 : 0;
    const file = `world/town/${id}.png`;
    img.save(path.join(outDir, file));
    files[file] = { kind: 'building', origin: 'derived', credits: [
      ...credits.map(([source, entry, notes]) => {
        const info = credit(source, entry);
        return { ...info, notes: `${info.notes} / modified for Agent Village: ${notes}` };
      }),
      { ...PROJECT_CREDIT, sources: [`drawn in code: tools/asset-pipeline/lib/build-homes.mjs (${id} layout and details)`] },
    ] };
    buildings[id] = {
      file, size: [img.w, img.h], origin: 'derived', kind: id, footprintSize: [width, depth],
      anchor: [16 + eave, img.h], sortY: img.h - 1,
      footprint: Array.from({ length: width * depth }, (_, index) => [index % width, -Math.floor(index / width)]),
      door: [door, img.h], entrance: entrances.map((column) => [column, 1]),
      ...(chimney && { animations: [{ ...smoke, offset: [chimney[0] + smoke.offset[0], chimney[1] + smoke.offset[1]] }] }),
    };
  }

  function pitched(width, eave, colour, pitch, roofY, wallHeight, wall, gableWall = wall, thatch = false) {
    const roof = gableRoof(roofSheet, { colour, pitch, width: width + eave * 2 });
    const wallY = roofY + Math.max(roof.bottom[eave], roof.bottom[eave + width - 1]) + 1;
    const img = new Img(roof.img.w, wallY + wallHeight);
    texFill(img, gableWall, (x, y) => x >= eave && x < eave + width &&
      y >= roofY && y - roofY >= roof.bottom[x] && y < wallY);
    texture(img, wall, eave, wallY, width, wallHeight - 2);
    const covering = thatch ? recolour(roof.img, straw) : roof.img;
    if (thatch) {
      for (let x = 2; x < covering.w - 2; x += 2) {
        const sunlit = x < covering.w / 2;
        for (let y = 3 + (x * 7 % 11); y < roof.bottom[x] - 7; y += 9 + (x % 5)) {
          if (!covering.get(x, y - 1)[3]) continue;
          rect(covering, x, y, 1, 2 + x % 4, straw[sunlit ? 6 : 4]);
          if (x % 3 === 0) rect(covering, x + 1, y + 1, 1, 2, straw[sunlit ? 4 : 2]);
        }
      }
      for (let x = 1; x < covering.w - 1; x++) {
        const edge = roof.bottom[x], light = x < covering.w / 2;
        const tuft = (x * 7 % 13) < 6 ? 2 : 3;
        rect(covering, x, edge - 3, 1, 3, straw[tuft + (light ? 2 : 0)]);
        rect(covering, x, edge, 1, 1, straw[1]);
      }
    }
    img.drawAll(covering, 0, roofY);
    return { img, wallY };
  }

  function step(img, center, width) {
    rect(img, center - width / 2, img.h - 5, width, 5, pal('stone', 0));
    rect(img, center - width / 2 + 1, img.h - 5, width - 2, 2, pal('stone', 4));
  }

  function plankDoor(img, center, width, height) {
    const x = center - width / 2, y = img.h - 5 - height;
    rect(img, x, y, width, height, ink);
    for (let plank = x + 2; plank < x + width - 2; plank += 4) {
      rect(img, plank, y + 3, 3, height - 4, oak[2]);
      rect(img, plank, y + 3, 1, height - 4, oak[3]);
      rect(img, plank + 1, y + 9 + (plank % 5), 1, 9, oak[1]);
    }
    for (const hinge of [8, height - 10]) {
      rect(img, x + 1, y + hinge, 5, 2, ink);
      rect(img, x + 2, y + hinge, 1, 1, pal('stone', 4));
    }
    rect(img, x + width - 7, y + Math.floor(height / 2), 2, 2, pal('sand', 0));
    step(img, center, width + 6);
  }

  function chimney(img, x, y, height) {
    rect(img, x, y + 2, 12, height, ink);
    texture(img, foundation, x + 1, y + 5, 10, height - 4);
    rect(img, x + 9, y + 5, 2, height - 4, pal('stone', 0));
    rect(img, x - 1, y, 14, 5, ink);
    rect(img, x, y + 1, 12, 3, pal('stone', 4));
    rect(img, x + 3, y + 1, 7, 2, pal('outline', 1));
    return [x + 6, y + 1];
  }

  function flowerBox(img, x, y, width, bloom) {
    rect(img, x, y, width, 5, ink);
    rect(img, x + 1, y + 1, width - 2, 2, oak[3]);
    for (let offset = 2; offset < width - 2; offset += 3) {
      const top = y - 2 - offset % 4;
      rect(img, x + offset, top, 2, y - top + 1, pal('foliage', 2 + offset % 3));
      rect(img, x + offset, top - 1, 2, 2, offset % 2 ? bloom : pal('highlight', 1));
    }
  }

  {
    const eave = 5;
    const { img, wallY } = pitched(64, eave, 'brown', 'steep', 2, 47, warmStone);
    texture(img, foundation, eave, img.h - 8, 64, 6);
    const door = eave + 19;
    plankDoor(img, door, 24, 40);
    const wx = eave + 36, wy = wallY + 7;
    img.drawAll(window.crop(3, 3, 18, 23), wx + 4, wy);
    for (const [x, shade] of [[wx, 3], [wx + 22, 2]]) {
      rect(img, x, wy, 5, 21, ink);
      rect(img, x + 1, wy + 1, 3, 19, oak[shade]);
      rect(img, x + 1, wy + 6, 3, 1, oak[1]);
      rect(img, x + 1, wy + 14, 3, 1, oak[1]);
    }
    for (const [x, y, width] of [[10, 7, 5], [14, 6, 3], [57, 8, 6], [61, 9, 3]]) {
      rect(img, x, img.h - y, width, 2, pal('foliage', 2));
      rect(img, x, img.h - y, width - 2, 1, pal('foliage', 3));
    }
    save('hut', img, 2, 2, eave, door, [0], [
      [ROOF, 'Gable Shingle Roof A', 'steep brown shingles'],
      [STONE, 'Jagged Stone Walls', 'warm rubble walls and dark foundation and chimney'],
      [WINDOWS, 'Brick House A', 'cut-down casement with wooden shutters'],
    ], chimney(img, 51, 11, 26));
  }

  {
    const eave = 5;
    const { img, wallY } = pitched(96, eave, 'brown', 'shallow', 13, 52, warmStone, plaster, true);
    texture(img, foundation, eave, img.h - 7, 96, 5);
    const door = eave + 37;
    plankDoor(img, door, 22, 41);
    rect(img, eave + 45, wallY - 15, 7, 8, oak[1]);
    rect(img, eave + 46, wallY - 14, 1, 6, oak[3]);
    for (const [x, bloom] of [[eave + 3, pal('cloth_warm', 2)], [eave + 65, pal('sand', 0)]]) {
      img.drawAll(x < door ? litWindow : window, x, wallY + 8);
      flowerBox(img, x, wallY + 35, window.w, bloom);
    }
    save('cottage', img, 3, 2, eave, door, [1], [
      [ROOF, 'Gable Shingle Roof A', 'shallow gable recoloured in straw tones and finished with a thatch fringe'],
      [STONE, 'Jagged Stone Walls', 'warm rubble and chimney masonry'],
      [PLASTER, 'Grainy Plain Wall', 'plaster in the gable'],
      [WINDOWS, 'Brick House A', 'two casements with flower boxes'],
    ], chimney(img, 15, 13, 29));
  }

  {
    const eave = 5;
    const { img, wallY } = pitched(96, eave, 'slate', 'steep', 2, 96, plaster);
    const upperBottom = wallY + 43;
    const center = Math.floor(img.w / 2);
    rect(img, center - 2, wallY - 41, 4, 42, oak[1]);
    rect(img, center - 2, wallY - 41, 1, 42, oak[3]);
    img.drawAll(litWindow.crop(3, 3, 18, 23), center - 9, wallY - 30);
    rect(img, center - 11, wallY - 7, 22, 2, oak[2]);
    texture(img, stone, eave, upperBottom, 96, img.h - upperBottom - 2);
    texture(img, foundation, eave, img.h - 8, 96, 6);
    for (const x of [eave, eave + 31, eave + 62, eave + 93]) {
      rect(img, x, wallY, 3, 41, oak[1]);
      rect(img, x, wallY, 1, 41, oak[3]);
    }
    for (const y of [wallY, upperBottom - 4]) {
      rect(img, eave - 2, y, 100, 4, oak[1]);
      rect(img, eave - 1, y + 1, 98, 1, oak[3]);
    }
    rect(img, eave, upperBottom, 96, 2, pal('stone', 0));
    for (const x of [eave + 5, eave + 36, eave + 67]) {
      img.drawAll(x === eave + 36 ? window : litWindow, x, wallY + 9);
      rect(img, x - 1, wallY + 36, 26, 2, oak[2]);
    }
    const door = eave + 48;
    img.drawAll(doorPanel, door - 16, img.h - 53);
    step(img, door, 36);
    img.drawAll(window, eave + 6, upperBottom + 13);
    img.drawAll(window, eave + 67, upperBottom + 13);
    const lanternX = door + 18, lanternY = upperBottom + 9;
    rect(img, lanternX, lanternY, 7, 2, ink);
    rect(img, lanternX + 2, lanternY + 2, 2, 3, ink);
    rect(img, lanternX, lanternY + 5, 6, 9, ink);
    rect(img, lanternX + 1, lanternY + 7, 4, 5, pal('sand', 0));
    rect(img, lanternX + 1, lanternY + 7, 2, 3, pal('sand', 2));
    save('house', img, 3, 2, eave, door, [1], [
      [ROOF, 'Gable Shingle Roof A', 'steep slate shingles'],
      [STONE, 'Jagged Stone Walls', 'stone ground floor and dark foundation'],
      [PLASTER, 'Grainy Plain Wall', 'plaster between the jetty timbers'],
      [WINDOWS, 'Brick House A', 'mullioned casements'],
      [DOORS, '12-Panel Door, 15-Panel Door', 'closed blue door'],
    ]);
  }

  {
    const img = new Img(128, 162);
    const box = (x, y, w, h, colour) => rect(img, x, y, w, h, colour);
    const rgb = hexRgb;
    const ivory = pal('highlight', 1), chalk = pal('highlight', 2);
    const limeShade = pal('highlight', 0), mortar = rgb('#afa69a');
    const timber = oak[1], woodLight = oak[3];
    const ember = pal('sand', 0), gold = pal('sand', 2);
    const clay = ['#5b2927', '#843721', '#a44730', '#bc5536', '#d46d43', '#e58c56'].map(rgb);
    const slab = recolour(stone, ['#867e7f', '#a49792', '#bcb1a3', '#d0c2ad'].map(rgb));
    const shadowSlab = recolour(stone, ['#595e70', '#767185', '#8b8390', '#a19696'].map(rgb));
    const leaves = ['#19332d', '#25562e', '#468232', '#75a743', '#a4bf51'].map(rgb);

    function polygon(points, paint) {
      const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
      for (let y = Math.min(...ys); y < Math.max(...ys); y++) {
        for (let x = Math.min(...xs); x < Math.max(...xs); x++) {
          let inside = false;
          for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
            const [ax, ay] = points[i], [bx, by] = points[j];
            if ((ay > y + 0.5) !== (by > y + 0.5) &&
                x + 0.5 < ax + (bx - ax) * (y + 0.5 - ay) / (by - ay)) inside = !inside;
          }
          if (inside) img.set(x, y, ...(typeof paint === 'function' ? paint(x, y) : paint));
        }
      }
    }

    function oval(cx, cy, rx, ry, colour) {
      for (let y = -ry; y <= ry; y++) {
        const half = Math.floor(rx * Math.sqrt(1 - (y / ry) ** 2));
        box(cx - half, cy + y, half * 2 + 1, 1, colour);
      }
    }

    function whitewash(x, y, w, h) {
      box(x, y, w, h, ink);
      box(x + 1, y + 1, w - 2, h - 2, ivory);
      box(x + 1, y + 4, 2, h - 8, chalk);
      box(x + w - 4, y + 3, 3, h - 5, limeShade);
      box(x + 1, y + 1, w - 2, 4, mortar);
      texture(img, foundation, x + 1, y + h - 7, w - 2, 6);
      for (let i = 0; i < w - 8; i += 9) {
        const top = y + 7 + (i * 7 % Math.max(1, h - 16));
        box(x + 4 + i, top, 3 + i % 4, 1, i % 2 ? chalk : limeShade);
        box(x + 5 + i, top + 1, 2, 1, i % 2 ? chalk : limeShade);
      }
    }

    // The concave pan is dark beside the raised, sunlit roll of each tile.
    function pan(run, fall, shaded = false) {
      const course = Math.floor(fall / 6);
      const bead = (run + course * 3 + 210) % 7;
      const end = fall % 6;
      const weathered = (Math.floor((run + course * 3) / 7) * 7 + course * 11) % 13 < 3;
      if (end === 5) return clay[shaded ? 0 : 1];
      if (bead === 0) return clay[shaded ? 1 : 2];
      if (bead === 1) return clay[shaded ? 3 : 5];
      if (bead === 2 || end === 4) return clay[shaded ? 2 : 4];
      return clay[(shaded ? 1 : 3) + Number(weathered)];
    }

    function casement(cx, y, w, h, lit) {
      const x = cx - Math.floor(w / 2);
      box(x - 4, y + 1, w + 8, h - 1, ink);
      box(x - 3, y + 2, w + 6, h - 3, pal('cloth_cool', 0));
      for (let slat = y + 4; slat < y + h - 1; slat += 3) {
        box(x - 3, slat, 3, 1, pal('cloth_cool', 1));
        box(x + w, slat, 3, 1, pal('cloth_cool', 1));
      }
      box(x, y, w, h, timber);
      box(x + 1, y + 1, w - 2, h - 2, lit ? ember : pal('roof', 0));
      if (lit) {
        box(x + 1, y + 2, w - 2, 2, gold);
        box(x + 1, y + Math.floor(h / 2) + 1, w - 2, 2, gold);
      }
      box(cx, y + 1, 1, h - 2, timber);
      box(x, y + Math.floor(h / 2), w, 1, timber);
      box(x - 2, y - 2, w + 4, 2, chalk);
      box(x - 2, y + h, w + 4, 2, mortar);
      box(x - 2, y + h, w + 4, 1, chalk);
    }

    // Ground shadows lie under the rear eave and extend out from the left wing.
    texture(img, slab, 25, 88, 78, 70);
    polygon([[25, 88], [102, 88], [102, 106], [69, 106], [49, 101], [47, 123],
      [38, 145], [25, 150]], (x, y) => shadowSlab.get(x - 25, y - 88).slice(0, 3));
    box(49, 156, 30, 5, ink);
    box(50, 156, 28, 2, limeShade);
    box(50, 158, 28, 2, mortar);

    // Rear range. The short shaded hips meet a long horizontal roll at the ridge.
    whitewash(5, 41, 118, 55);
    box(6, 43, 116, 3, pal('stone', 3));
    polygon([[2, 42], [3, 32], [26, 12], [102, 12], [125, 32], [126, 42],
      [123, 47], [5, 47]], ink);
    polygon([[4, 41], [5, 33], [27, 14], [101, 14], [123, 33], [124, 41]], (x, y) => {
      const hip = 15 + Math.floor((41 - y) * 0.44);
      if (x === hip) return clay[5];
      if (x === 127 - hip) return clay[2];
      if (x > 127 - hip) return pan(y * 2, x - (127 - hip), true);
      if (x < hip) return pan(y * 2, hip - x);
      return pan(x, y - 14);
    });
    box(5, 41, 118, 2, clay[2]);
    box(5, 43, 118, 2, clay[0]);
    box(26, 12, 76, 4, clay[1]);
    for (let x = 27; x < 101; x += 8) box(x, 12, Math.min(7, 102 - x), 2, clay[4]);
    chimney(img, 87, 3, 23);
    box(88, 23, 7, 1, limeShade);

    casement(42, 60, 15, 19, true);
    casement(86, 60, 15, 19, true);
    box(54, 62, 20, 29, ink);
    for (let x = 56; x < 73; x += 4) {
      box(x, 64, 3, 26, timber);
      box(x, 64, 1, 24, woodLight);
    }
    box(56, 71, 17, 2, oak[0]);
    box(56, 83, 17, 2, oak[0]);
    box(68, 77, 2, 2, ember);
    box(51, 59, 26, 4, timber);
    box(52, 59, 24, 1, woodLight);
    box(52, 91, 24, 3, mortar);
    box(53, 91, 22, 1, chalk);

    // Wings share a section, mirrored around the courtyard. The inside walls
    // descend from the low eaves to the paving, while the high edges face out.
    for (const left of [true, false]) {
      const mirror = (x) => left ? x : 127 - x;
      const plane = (points, paint) => polygon(
        points.map(([x, y]) => [left ? x : 128 - x, y]), paint);
      const x = left ? 5 : 99;
      plane([[24, 66], [36, 77], [36, 111], [30, 142], [24, 146]], left ? mortar : limeShade);
      plane([[29, 79], [35, 82], [35, 114], [29, 139]], left ? pal('stone', 3) : ivory);
      plane([[28, 135], [35, 111], [35, 118], [29, 145]], pal('stone', 1));
      whitewash(x, 116, 24, 36);
      plane([[5, 106], [29, 119], [29, 126], [5, 126]], ink);
      plane([[6, 109], [27, 120], [27, 125], [6, 125]], left ? chalk : limeShade);
      plane([[5, 53], [9, 48], [36, 69], [36, 74]], mortar);
      plane([[2, 58], [9, 51], [36, 72], [33, 124], [3, 111]], ink);
      plane([[4, 58], [9, 54], [34, 73], [31, 121], [4, 109]],
        (px, y) => pan(y, mirror(px) - 3, left));
      plane([[3, 108], [33, 121], [33, 125], [3, 112]], clay[0]);
      plane([[4, 108], [32, 120], [32, 122], [4, 110]], left ? clay[3] : clay[4]);
      plane([[4, 59], [6, 57], [6, 108], [4, 109]], left ? clay[3] : clay[5]);
      casement(left ? 16 : 111, 128, 9, 12, left);
    }

    function plantedPot(x, y) {
      oval(x + 2, y + 1, 8, 2, pal('stone', 3));
      polygon([[x - 6, y - 10], [x + 7, y - 10], [x + 5, y], [x + 2, y + 2],
        [x - 3, y + 2], [x - 5, y]], ink);
      oval(x, y - 5, 5, 6, clay[2]);
      box(x - 4, y - 8, 3, 7, clay[4]);
      oval(x, y - 10, 7, 3, clay[0]);
      box(x - 6, y - 12, 12, 2, clay[5]);
      for (const [dx, dy, rx, ry] of [[-4, -15, 4, 3], [3, -16, 5, 3], [0, -19, 3, 4]]) {
        oval(x + dx, y + dy, rx, ry, leaves[1]);
        oval(x + dx - 1, y + dy - 1, rx - 1, 1, leaves[3]);
      }
    }

    // A diagonal garden bench and glazed water jar leave the central route open.
    polygon([[34, 112], [46, 102], [46, 110], [35, 121]], ink);
    polygon([[35, 113], [45, 104], [45, 108], [35, 117]], timber);
    polygon([[34, 118], [45, 109], [50, 112], [39, 122]], woodLight);
    polygon([[34, 118], [39, 121], [50, 112], [50, 114], [39, 125], [34, 121]], timber);
    box(37, 122, 2, 6, ink);
    box(47, 115, 2, 5, ink);
    plantedPot(48, 140);
    oval(67, 134, 8, 3, pal('stone', 3));
    oval(65, 129, 7, 8, ink);
    oval(65, 129, 6, 7, pal('cloth_cool', 0));
    oval(63, 127, 3, 5, pal('cloth_cool', 1));
    box(61, 127, 2, 3, pal('cloth_cool', 2));
    oval(65, 121, 5, 3, ink);
    oval(65, 120, 4, 1, pal('cloth_cool', 2));

    // Lemon tree in a raised bed. Its trunk and flagstones stay visible below the canopy.
    oval(86, 133, 16, 6, pal('stone', 3));
    oval(85, 131, 13, 7, pal('stone', 0));
    oval(85, 129, 13, 6, mortar);
    oval(85, 129, 10, 4, timber);
    for (const [x, y] of [[77, 126], [73, 129], [78, 132], [85, 134], [93, 132], [97, 129]]) {
      box(x, y, 3, 1, limeShade);
    }
    polygon([[79, 130], [83, 126], [84, 108], [78, 101], [81, 98], [87, 108],
      [92, 101], [94, 102], [88, 114], [87, 126], [91, 130], [86, 129]], ink);
    polygon([[82, 128], [85, 125], [85, 110], [88, 109], [86, 126], [88, 128]], woodLight);
    for (const [x, y, rx, ry] of [[85, 92, 15, 13], [76, 95, 10, 10], [95, 95, 9, 10],
      [84, 102, 13, 10], [94, 103, 8, 7]]) oval(x, y, rx, ry, leaves[0]);
    for (const [x, y, rx, ry] of [[85, 92, 14, 12], [76, 94, 9, 9], [94, 94, 9, 8],
      [83, 101, 12, 9], [94, 102, 7, 7]]) oval(x, y, rx, ry, leaves[1]);
    for (const [x, y, rx, ry] of [[81, 88, 9, 6], [74, 93, 6, 5], [91, 89, 8, 5],
      [81, 99, 8, 5], [94, 97, 6, 4], [91, 105, 5, 2]]) oval(x, y, rx, ry, leaves[2]);
    for (const [x, y, w] of [[77, 84, 7], [87, 85, 5], [72, 90, 5], [80, 93, 5],
      [91, 91, 5], [74, 98, 4], [86, 99, 4], [95, 95, 3], [81, 105, 4]]) {
      box(x, y, w, 2, leaves[3]);
      box(x + 1, y, 2, 1, leaves[4]);
    }
    for (const [x, y] of [[75, 94], [86, 88], [96, 100], [86, 104], [80, 100]]) {
      box(x, y, 3, 3, timber);
      box(x, y, 2, 2, ember);
      box(x, y, 1, 1, gold);
    }
    plantedPot(94, 145);

    // Low street wall, with the open leaves turned back into the courtyard.
    for (const [x, w] of [[4, 46], [78, 46]]) {
      whitewash(x, 148, w, 12);
      box(x + 1, 153, w - 2, 4, ivory);
      box(x - 1, 146, w + 2, 6, ink);
      for (let dx = 0; dx < w; dx++) {
        for (let dy = 0; dy < 4; dy++) img.set(x + dx, 147 + dy, ...pan(dx, dy));
      }
    }
    for (const left of [true, false]) {
      const side = (x) => left ? x : 127 - x;
      const points = [[42, 137], [50, 143], [50, 158], [42, 150]];
      polygon(points.map(([x, y]) => [side(x), y]), ink);
      for (let i = 0; i < 6; i++) {
        box(side(43 + i), 139 + i, 1, 11, i % 2 ? timber : woodLight);
        box(side(43 + i), 146 + i, 1, 2, clay[0]);
      }
      const x = left ? 46 : 75;
      whitewash(x, 139, 7, 21);
      box(x - 2, 137, 11, 5, ink);
      box(x - 1, 137, 9, 2, clay[4]);
      box(x - 1, 139, 9, 1, clay[2]);
    }
    box(77, 142, 3, 3, ink);
    box(75, 145, 7, 7, ink);
    box(76, 146, 5, 4, ember);
    box(77, 146, 2, 3, gold);

    save('courtyard_house', img, 4, 3, 0, 64, [1, 2], [
      [STONE, 'Jagged Stone Walls', 'recoloured flagstones, foundation and chimney masonry'],
    ]);
  }

  return buildings;
}
