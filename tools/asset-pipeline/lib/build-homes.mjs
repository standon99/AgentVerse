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
    const img = new Img(128, 112);
    const paving = recolour(stone, ['#867e7f', '#958080', '#af9b8f', '#c4b499'].map(hexRgb));
    const roofTile = recolour(stone, ['#a2794b', '#ad844f', '#c4b499', '#d4be95'].map(hexRgb));
    const shade = pal('stone', 3), lime = pal('highlight', 1);
    const wall = (x, top, width, height) => {
      rect(img, x, top, width, height, ink);
      texture(img, plaster, x + 1, top + 1, width - 2, height - 2);
      rect(img, x + width - 3, top + 2, 2, height - 3, shade);
      for (let course = 6; width >= 12 && course < height - 5; course += 5) {
        const start = x + (course % 2 ? 2 : width - 8);
        rect(img, start, top + course, 5, 2, straw[6]);
      }
      rect(img, x + 1, top + height - 4, width - 2, 3, shade);
    };
    const flatRoof = (x, top, width, depth) => {
      rect(img, x, top, width, depth, ink);
      rect(img, x + 1, top + 1, width - 2, depth - 2, lime);
      texture(img, roofTile, x + 4, top + 4, width - 8, depth - 10);
      rect(img, x + 4, top + 4, width - 8, 2, oak[1]);
      rect(img, x + width - 6, top + 5, 2, depth - 11, oak[2]);
      rect(img, x + 2, top + depth - 5, width - 4, 3, shade);
    };
    texture(img, paving, 23, 45, 82, 64);
    rect(img, 49, 106, 30, 6, shade);
    rect(img, 50, 106, 28, 2, lime);
    wall(2, 25, 124, 35);
    flatRoof(1, 3, 126, 26);
    img.drawAll(window.crop(4, 5, 16, 21), 57, 32);
    for (const x of [2, 99]) {
      wall(x, 69, 27, 28);
      flatRoof(x - 1, 23, 29, 50);
      const innerEdge = x < 64 ? x + 27 : x - 5;
      rect(img, innerEdge, 60, 5, 34, shade);
      rect(img, innerEdge, 61, 1, 33, oak[2]);
      img.drawAll(window.crop(5, 6, 14, 18), x + 6, 75);
    }
    // Clay pots and a bench sit inside the gate, on the flagstones.
    for (const [x, y] of [[39, 80], [47, 88]]) {
      rect(img, x + 1, y, 9, 9, ink);
      rect(img, x + 2, y + 1, 7, 7, pal('brick', 2));
      rect(img, x + 2, y + 1, 2, 5, pal('cloth_warm', 3));
      rect(img, x, y - 2, 11, 4, ink);
      rect(img, x + 1, y - 2, 9, 2, pal('brick', 4));
      for (const [dx, dy, width, height] of [[1, -8, 9, 5], [3, -12, 6, 10], [0, -6, 11, 3]]) {
        rect(img, x + dx, y + dy, width, height, pal('foliage', 2));
        rect(img, x + dx + 1, y + dy, width - 2, 2, pal('foliage', 4));
      }
    }
    for (const x of [75, 91]) rect(img, x, 76, 3, 13, ink);
    rect(img, 73, 75, 23, 9, ink);
    rect(img, 74, 76, 21, 2, oak[3]);
    rect(img, 74, 80, 21, 2, oak[2]);
    for (const x of [2, 78]) {
      wall(x, 95, 48, 15);
      rect(img, x + 1, 95, 46, 3, lime);
    }
    for (const x of [47, 77]) {
      wall(x, 91, 5, 19);
      rect(img, x, 91, 5, 2, lime);
    }
    save('courtyard_house', img, 4, 3, 0, 64, [1, 2], [
      [STONE, 'Jagged Stone Walls', 'recoloured flagstones'],
      [PLASTER, 'Grainy Plain Wall', 'whitewashed walls and recoloured flat roofs'],
      [WINDOWS, 'Brick House A', 'small inset casements'],
    ]);
  }

  return buildings;
}
