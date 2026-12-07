import path from 'node:path';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';
import { Img } from './img.mjs';

const FRAMES = [
  [
    '................',
    '......#####.....',
    '....##WWWWW##...',
    '...#WWWWWWWWW#..',
    '...#WWWWWWWWWW#.',
    '..#WWWW#WWW#WW#.',
    '..#WWWW#WWW#WW#.',
    '..#WWWWWWWWWWW#.',
    '..#WWWWWW#WWWW#.',
    '..#WWWWWWWWWWW#.',
    '.#SWWWWWWWWWWW#.',
    '#SSWWWWWWWWWWS#.',
    '.#SSWWSWWWSWWS#.',
    '..##SG#SSG#SS#..',
    '....##.###.##...',
    '................',
  ],
  [
    '................',
    '......#####.....',
    '....##WWWWW##...',
    '...#WWWWWWWWW#..',
    '...#WWWWWWWWWW#.',
    '..#WWWW#WWW#WW#.',
    '..#WWWW#WWW#WW#.',
    '..#WWWWWWWWWWW#.',
    '..#WWWWWW#WWWW#.',
    '.#SWWWWWWWWWWW#.',
    '#SSWWWWWWWWWWW#.',
    '.#SWWWWWWWWWWS#.',
    '..#SSWWSWWWSWS#.',
    '...##SG#SSG#SS#.',
    '.....##.###.##..',
    '................',
  ],
  [
    '................',
    '......#####.....',
    '....##WWWWW##...',
    '...#WWWWWWWWW#..',
    '...#WWWWWWWWWW#.',
    '..#WWWWWWWWWWW#.',
    '..#WWW##WWW##W#.',
    '..#WWWWWWWWWWW#.',
    '..#WWWWWW#WWWW#.',
    '..#WWWWWWWWWWW#.',
    '.#SWWWWWWWWWWW#.',
    '#SSWWWWWWWWWWS#.',
    '.#SSWWWSWWWSWS#.',
    '..#SSWSG#SSG##..',
    '...#####.###....',
    '................',
  ],
  [
    '................',
    '......#####.....',
    '....##WWWWW##...',
    '...#WWWWWWWWW#..',
    '...#WWWWWWWWWW#.',
    '..#WWWW#WWW#WW#.',
    '..#WWWW#WWW#WW#.',
    '..#WWWWWWWWWWW#.',
    '..#WWWWWW#WWWW#.',
    '..#WWWWWWWWWWW#.',
    '..#WWWWWWWWWWW#.',
    '.#SWWWWWWWWWWS#.',
    '#SSSWWSWWWSWWS#.',
    '.##SSG#SSG#SS#..',
    '...###.###.##...',
    '................',
  ],
];

export function buildGhost(outDir, files, palette) {
  const size = 16;
  const colours = {
    '#': palette.ramps.outline.colours[1],
    W: palette.ramps.highlight.colours.at(-1),
    S: palette.ramps.highlight.colours[0],
    G: palette.ramps.stone.colours.at(-1),
  };
  for (const key of Object.keys(colours)) {
    colours[key] = colours[key].slice(1).match(/../g).map((pair) => Number.parseInt(pair, 16));
  }
  const strip = new Img(size * FRAMES.length, size);
  FRAMES.forEach((rows, frame) => rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const colour = colours[row[x]];
      if (colour) strip.set(frame * size + x, y, ...colour);
    }
  }));
  const file = 'world/effects/subagent_ghost.png';
  strip.save(path.join(outDir, file));
  files[file] = {
    kind: 'effect', origin: 'project',
    credits: [{ ...PROJECT_CREDIT, sources: ['drawn in code: tools/asset-pipeline/lib/ghost.mjs (subagent_ghost)'] }],
  };
  return { file, frameSize: [size, size], frames: FRAMES.length, frameMs: 220 };
}
