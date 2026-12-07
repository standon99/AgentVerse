// Draw the small props on the village pixel grid using the master palette.
import path from 'node:path';
import { Img } from './img.mjs';
import { hexRgb, outlineInside } from './pixel.mjs';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';

function painter(image, palette) {
  const colour = (ramp, step) => hexRgb(palette.ramps[ramp].colours[step]);
  const rect = (x, y, w, h, fill) => image.fillRect(x, y, w, h, ...fill);
  const shape = (points, fill) => {
    const rows = points.map(([, y]) => y);
    for (let y = Math.min(...rows); y < Math.max(...rows); y++) {
      const edges = [];
      for (let i = 0; i < points.length; i++) {
        const [x1, y1] = points[i];
        const [x2, y2] = points[(i + 1) % points.length];
        if (y + 0.5 > Math.min(y1, y2) && y + 0.5 < Math.max(y1, y2)) {
          edges.push(Math.round(x1 + (x2 - x1) * (y + 0.5 - y1) / (y2 - y1)));
        }
      }
      edges.sort((a, b) => a - b);
      for (let i = 0; i < edges.length; i += 2) rect(edges[i], y, edges[i + 1] - edges[i], 1, fill);
    }
  };
  return { colour, rect, shape, outline: colour('outline', 0), wood: (step) => colour('wood', step) };
}

function barrel({ colour, rect, shape, wood }) {
  shape([[5, 1], [13, 1], [16, 4], [18, 10], [18, 15], [16, 22], [13, 24], [5, 24], [2, 22], [0, 15], [0, 10], [2, 4]], wood(3));
  shape([[3, 5], [7, 6], [5, 12], [6, 22], [3, 21], [1, 13]], wood(4));
  shape([[12, 6], [16, 4], [18, 12], [16, 22], [12, 24], [13, 14]], wood(2));
  shape([[8, 6], [9, 7], [8, 14], [9, 23], [8, 23], [7, 14]], wood(2));
  shape([[2, 4], [6, 0], [12, 0], [16, 2], [17, 5], [14, 7], [5, 7]], wood(1));
  shape([[3, 4], [6, 1], [12, 1], [15, 3], [15, 4], [12, 6], [6, 6]], colour('soil', 3));
  rect(6, 3, 8, 1, wood(3));
  rect(6, 5, 7, 1, wood(4));
  for (const y of [8, 17]) {
    shape([[1, y], [5, y + 2], [13, y + 2], [17, y], [18, y + 2], [13, y + 4], [5, y + 4], [0, y + 2]], colour('metal', 1));
    rect(5, y + 2, 8, 1, colour('stone', 2));
    rect(3, y + 1, 2, 1, colour('stone', 3));
  }
}

function crate({ colour, outline, rect, shape, wood }) {
  const box = (x, y, width, height) => {
    const side = width - 5;
    shape([[x, y + 4], [x + 5, y], [x + width, y], [x + side, y + 4]], colour('soil', 3));
    shape([[x + side, y + 4], [x + width, y], [x + width, y + height - 4], [x + side, y + height]], wood(2));
    rect(x, y + 4, side, height - 4, wood(4));
    for (const row of [5, height - 2]) rect(x, y + row, side, 1, wood(2));
    for (let row = 8; row < height - 2; row += 3) {
      rect(x + 3, y + row, side - 5, 1, wood(2));
      shape([[x + side, y + row], [x + width, y + row - 4], [x + width, y + row - 3], [x + side, y + row + 1]], wood(1));
    }
    rect(x + 1, y + 5, 2, height - 6, wood(3));
    rect(x + side - 2, y + 4, 1, height - 4, wood(1));
    for (const row of [6, height - 3]) {
      rect(x + 2, y + row, 1, 1, outline);
      rect(x + side - 3, y + row, 1, 1, outline);
    }
  };
  box(0, 10, 24, 16);
  box(2, 0, 17, 13);
  rect(9, 2, 6, 1, wood(4));
}

function sacks({ colour, rect, shape, wood }) {
  const cloth = colour('sand', 1);
  const light = colour('sand', 2);
  const shade = colour('soil', 3);
  const seam = wood(2);
  const upright = (x, y) => {
    const bag = (points, fill) => shape(points.map(([left, top]) => [x + left, y + top]), fill);
    bag([[3, 0], [8, 0], [7, 3], [11, 8], [12, 14], [9, 18], [3, 18], [0, 15], [0, 9], [4, 3]], seam);
    bag([[4, 1], [7, 1], [6, 4], [10, 8], [11, 14], [8, 16], [3, 16], [1, 14], [1, 9], [5, 4]], shade);
    bag([[5, 5], [7, 5], [9, 9], [9, 13], [7, 15], [3, 15], [1, 13], [2, 9]], cloth);
    rect(x + 3, y + 9, 2, 4, light);
    rect(x + 4, y + 3, 4, 1, seam);
    rect(x + 4, y + 2, 3, 1, light);
  };
  upright(7, 0);
  upright(0, 2);
  shape([[9, 14], [14, 10], [20, 10], [23, 13], [26, 12], [26, 16], [23, 16], [20, 20], [12, 20], [8, 18]], seam);
  shape([[9, 15], [14, 11], [19, 11], [23, 14], [24, 14], [21, 17], [19, 19], [12, 19], [9, 17]], shade);
  shape([[10, 15], [14, 11], [19, 11], [21, 13], [19, 17], [13, 18], [10, 17]], cloth);
  rect(13, 13, 5, 1, light);
  rect(23, 13, 2, 1, light);
}

function woodpile({ colour, outline, rect, shape, wood }) {
  const log = (x, y) => {
    const piece = (points, fill) => shape(points.map(([left, top]) => [x + left, y + top]), fill);
    piece([[0, 5], [4, 0], [10, 0], [11, 3], [7, 9], [1, 9]], wood(1));
    piece([[2, 4], [5, 1], [9, 1], [7, 4]], wood(4));
    const end = x % 2 === 0 ? [[1, 5], [7, 5], [5, 8], [2, 8]] : [[3, 4], [7, 7], [6, 8], [1, 8]];
    piece(end, colour('sand', 1));
    rect(x + 3, y + 5, 2, 1, colour('sand', 2));
    rect(x + 4, y + 7, 1, 1, colour('soil', 2));
    rect(x + 6, y + 2, 3, 1, wood(3));
  };
  for (const [y, positions] of [[12, [2, 8, 14, 20]], [6, [3, 9, 15]], [0, [6, 12]]]) {
    for (const x of positions) log(x, y);
  }
  for (const [x, y] of [[0, 4], [26, 2]]) {
    shape([[x, y + 2], [x + 2, y], [x + 4, y + 2], [x + 4, 22], [x, 22]], outline);
    rect(x + 1, y + 2, 2, 19 - y, wood(3));
    rect(x + 1, y + 2, 1, 6, wood(4));
  }
}

function flowerPlanter({ colour, outline, rect, shape, wood }) {
  const leaf = (step) => colour('foliage', step);
  shape([[0, 10], [4, 7], [18, 7], [22, 10], [19, 18], [16, 20], [6, 20], [3, 18]], wood(2));
  shape([[2, 11], [20, 11], [17, 18], [6, 19], [4, 17]], wood(4));
  for (const x of [6, 10, 14, 17]) rect(x, 13, 1, 5, wood(3));
  shape([[0, 10], [4, 7], [18, 7], [22, 10], [20, 13], [2, 13]], wood(3));
  shape([[2, 10], [5, 8], [17, 8], [20, 10], [17, 11], [5, 11]], outline);
  shape([[2, 9], [5, 6], [8, 7], [11, 4], [15, 6], [19, 6], [20, 11], [18, 15], [16, 14], [15, 11], [8, 12], [6, 16], [4, 15], [5, 12]], leaf(2));
  for (const [x, y] of [[3, 8], [6, 11], [9, 7], [14, 8], [17, 11], [18, 8]]) {
    rect(x, y, 2, 2, leaf(3));
    rect(x, y, 1, 1, leaf(4));
  }
  for (const [x, y, dark, light] of [
    [4, 3, colour('cloth_warm', 2), colour('brick', 4)],
    [10, 0, colour('sand', 0), colour('sand', 2)],
    [16, 3, colour('cloth_cool', 1), colour('cloth_cool', 3)],
    [11, 6, colour('cloth_warm', 2), colour('brick', 4)],
  ]) {
    rect(x + 1, y, 3, 5, dark);
    rect(x, y + 1, 5, 3, dark);
    rect(x + 1, y + 1, 2, 2, light);
  }
}

function scarecrow({ colour, outline, rect, shape, wood }) {
  const straw = colour('sand', 1);
  const shade = colour('soil', 3);
  const coat = colour('cloth_cool', 0);
  rect(11, 13, 4, 31, wood(3));
  rect(12, 30, 1, 13, wood(4));
  rect(0, 20, 26, 3, wood(3));
  for (const [x, y, width] of [[0, 19, 6], [20, 19, 6], [0, 21, 6], [20, 21, 6], [1, 23, 5], [20, 24, 5], [9, 33, 8]]) rect(x, y, width, 2, straw);
  shape([[3, 18], [8, 19], [10, 16], [16, 16], [19, 19], [23, 18], [24, 25], [18, 25], [18, 34], [16, 33], [14, 35], [12, 33], [10, 35], [7, 33], [8, 25], [3, 25]], coat);
  shape([[13, 18], [17, 17], [17, 25], [18, 32], [14, 34], [12, 30]], colour('roof', 2));
  shape([[5, 20], [9, 19], [11, 17], [12, 20], [9, 23], [4, 23]], colour('cloth_cool', 1));
  rect(9, 27, 3, 3, colour('cloth_warm', 2));
  rect(10, 27, 2, 1, colour('brick', 4));
  shape([[8, 7], [18, 7], [18, 13], [16, 17], [11, 18], [8, 15]], shade);
  shape([[8, 9], [16, 8], [17, 13], [14, 16], [10, 16], [8, 13]], straw);
  rect(10, 10, 1, 2, outline);
  rect(14, 10, 1, 2, outline);
  rect(11, 14, 4, 1, wood(2));
  shape([[3, 7], [7, 5], [9, 1], [11, 0], [16, 0], [18, 2], [19, 5], [22, 6], [22, 9], [17, 10], [7, 10], [3, 9]], shade);
  shape([[5, 7], [9, 5], [10, 2], [15, 1], [17, 3], [17, 6], [20, 7], [18, 8], [7, 9]], straw);
  rect(9, 5, 9, 2, wood(2));
  rect(11, 2, 4, 1, colour('sand', 2));
}

export function buildProps(outDir, files, palette) {
  const props = {};
  const drawings = [
    ['barrel', 18, 24, barrel],
    ['crate', 24, 26, crate],
    ['sacks', 26, 20, sacks],
    ['woodpile', 30, 22, woodpile],
    ['flower_planter', 22, 20, flowerPlanter],
    ['scarecrow', 26, 44, scarecrow],
  ];
  for (const [kind, width, height, draw] of drawings) {
    const image = new Img(width, height);
    const pixels = painter(image, palette);
    draw(pixels);
    outlineInside(image, pixels.outline);
    const file = `world/city/${kind}.png`;
    image.save(path.join(outDir, file));
    const credit = { ...PROJECT_CREDIT, sources: [`drawn in code: tools/asset-pipeline/lib/build-props.mjs (${kind})`] };
    files[file] = { kind: 'prop', origin: 'project', credits: [credit] };
    props[kind] = { file, size: [width, height], origin: 'project', kind, anchor: [width / 2, height], sortY: height - 1, footprint: [[0, 0]] };
  }
  return props;
}
