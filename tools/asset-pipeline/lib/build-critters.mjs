// Project pixel art using the same LPC ramps as the stock animals.
import path from 'node:path';
import { Img } from './img.mjs';
import { ANIMAL_RAMPS as ramps } from './animal-models.mjs';
import { hexRgb } from './pixel.mjs';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';

const rabbitColours = {
  o: ramps.faceTan.ol, d: ramps.faceTan.c[0], b: ramps.faceTan.c[2], h: ramps.golden.c[2],
  w: ramps.white.c[3], e: ramps.eye.ol, p: ramps.pink.c[2],
};
const foxColours = {
  o: ramps.ginger.ol, d: ramps.ginger.c[0], b: ramps.bill.c[1], h: ramps.brownHen.c[3],
  w: ramps.white.c[2], e: ramps.eye.ol, k: ramps.black.c[1],
};

function pixels(image, rows, x, y, colours, flip = false) {
  rows.forEach((row, dy) => Array.from(row).forEach((symbol, dx) => {
    const fill = colours[symbol];
    if (fill) image.set(x + (flip ? row.length - 1 - dx : dx), y + dy, ...fill);
  }));
}

function rabbit(animation, index, direction, frame) {
  const image = new Img(frame.w, frame.h);
  const hop = animation === 'walk';
  const nibble = animation === 'graze';
  const lift = hop ? [0, 1, 2, 1][index] : 0;
  const side = direction === 'e' || direction === 'w';
  const flip = direction === 'w';
  const back = direction === 'n';
  const x = side ? 3 : 5;
  const y = 5 - lift;
  if (side) {
    pixels(image, [
      '............', '.....oooo...', '.wooohbbbo..', 'owohhhbebo..',
      '.odbbdboboo.', '..obbbdoo...', '..oooooo....',
    ], x, y + (nibble ? 2 : 1), rabbitColours, flip);
    pixels(image, nibble ? (index ? ['.......oo...', '......oboo..'] : ['.......oo...', '......obop..']) :
      index % 2 ? ['.......oo.o.', '.......opoo.', '.......obbo.'] :
        ['.......o.oo.', '......op.op.', '......obobo.'], x, y - (nibble ? 0 : 1), rabbitColours, flip);
    pixels(image, [hop ? ['..ooo..oo...', '...oo...oo..', '.ooo....ooo.', '...oo.oo....'][index] : '..ooo..oo...'],
      x, y + 8, rabbitColours, flip);
  } else {
    pixels(image, [
      '..oo.oo.', index % 2 ? '.opobo..' : '..opopo.', '..obobo.', '.oohhboo',
      back ? '.ohhhbbo' : '.obebebo', back ? '.obbbdbo' : '.obhpwbo',
      back ? '.odwwbdo' : '.odbbddo', '..ooooo.', hop ? ['..oo.oo.', '...o.oo.', '.oo...oo', '..oo.o..'][index] : '..oo.oo.',
    ].slice(nibble ? 1 : 0), x, y + (nibble ? 1 : 0), rabbitColours);
  }
  return image;
}

function fox(animation, index, direction, frame) {
  const image = new Img(frame.w, frame.h);
  const walk = animation === 'walk';
  const side = direction === 'e' || direction === 'w';
  const back = direction === 'n';
  const flip = direction === 'w';
  const y = 4 + (walk ? index % 2 : 0);
  if (side) {
    pixels(image, walk ? [
      '..............o..o..', '.............obokbo.', '.............ohhboo.', '............ohhebbo.',
      '.....ooooooooobwwbeo', '....obhhhhbbbobwwoo.', '..oobbbbbbbbbbwwdo..', '.owwbbddbbbbbbodo...',
      'owwboooobboooobbo...', '.ooo....oko...oko...',
    ] : [
      '.............o..o...', '............obokbo..', '............ohhboo..', '...........ohhebbo..',
      '..........ooobwwbeo.', '.........obbbwwwoo.', '........obbbbwwdo..', '....oo.obbbbbwdo...',
      '..oowwobbbbbbbko...', '.owwbhbbbbdbboko...', '..ooooooooooooo....',
    ].map((row) => row.padEnd(20, '.')), 3, y, foxColours, flip);
    if (walk) pixels(image, [
      ['.......oko.....oko..', '......oko.......oko.'],
      ['.........ko...ko....', '.........ko...ko....'],
      ['.........oko.oko....', '..........oko.oko...'],
      ['........ko.....ko...', '........ko.....ko...'],
    ][index], 3, y + 9, foxColours, flip);
    if (!walk && index === 1) pixels(image, ['..............eb....'], 3, y + 3, foxColours, flip);
  } else {
    pixels(image, [
      '..o.....o...', '.obo...ob...', '.okbo.obko..', '.obhoohbbo..',
      back ? '.ohhhhhbbo..' : !walk && index ? '.obbebeobo..' : '.obebheobo..', back ? '.ohbbbbbbo..' : '..obbeboo...',
      back ? '.obbbbbbbbo.' : '..obwwwbo...', back ? (index % 2 ? '.obbbbbbwwo.' : '.obbbbbbbwo.') : '..obwwwko...',
      back ? '..okbboowwo.' : '..okwwkko...', walk ? ['...ko..oo...', '..oko...oo..', '...oo..ok...', '...oo...oko.'][index] : '...oo..oo...',
    ], 7, y, foxColours);
  }
  return image;
}

const walk = (frameMs) => ({ frames: 4, frameMs, loop: true });
const idle = { frames: 2, frameMs: 720, loop: true };
export const CRITTERS = {
  rabbit: {
    name: 'Rabbit', frame: { w: 18, h: 16, ax: 9, ay: 14 }, drawFrame: rabbit,
    frontScale: [0.9, 1.15], shadow: { cx: 0, rx: 3.8, ry: 2.2 },
    animations: { walk: walk(105), idle, graze: { frames: 2, frameMs: 180, loop: true } },
    graze: 'nibbling', variants: { brown: { body: ramps.faceTan, tail: ramps.white } },
  },
  fox: {
    name: 'Fox', frame: { w: 26, h: 18, ax: 13, ay: 16 }, drawFrame: fox,
    frontScale: [0.85, 1.2], shadow: { cx: 0, rx: 6.7, ry: 2.8 },
    animations: { walk: walk(125), idle },
    graze: 'sitting', variants: { red: { body: ramps.bill, chest: ramps.white, legs: ramps.black } },
  },
};

export const BUTTERFLY_COLOURS = ['white', 'yellow', 'blue'];
const wings = [
  [ramps.white.c[1], ramps.white.c[3]],
  [ramps.beak.c[1], ramps.beak.c[3]],
  [hexRgb('#57a5d8'), hexRgb('#b5e6f5')],
];
export function butterflyStrip(index) {
  const strip = new Img(14, 5);
  const [edge, light] = wings[index];
  const colours = { e: edge, w: light, o: ramps.eye.ol };
  pixels(strip, ['.e...e.', 'ewe.ewe', 'ewwowwe', '.eoeoe.', '..e.e..'], 0, 0, colours);
  pixels(strip, ['..e.e..', '.ew.we.', '.ewowe.', '..eoe..', '...o...'], 7, 0, colours);
  return strip;
}

export function buildButterflies(outDir, files) {
  return Object.fromEntries(BUTTERFLY_COLOURS.map((colour, index) => {
    const id = `butterfly_${colour}`;
    const file = `world/effects/${id}.png`;
    butterflyStrip(index).save(path.join(outDir, file));
    files[file] = { kind: 'effect', origin: 'project', credits: [
      { ...PROJECT_CREDIT, sources: [`drawn in code: tools/asset-pipeline/lib/build-critters.mjs (${id})`] },
    ] };
    return [id, { file, frameSize: [7, 5], frames: 2, frameMs: 120 }];
  }));
}
