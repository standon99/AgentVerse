/**
 * PLACEHOLDER ART, generated in code. The art direction is still awaiting approval, so this is
 * deliberately plain: one grass tile and a tiny villager. Each sprite is a character map;
 * each character is one pixel in the palette below ('.' is transparent).
 */

const PALETTE: Readonly<Record<string, string>> = {
  h: '#6b3f1f', // hair
  s: '#f2c27b', // skin
  k: '#c8915a', // closed eyelids
  e: '#2b1d14', // eyes
  t: '#3f6fb5', // tunic
  T: '#2f5490', // tunic shade
  p: '#5a4632', // trousers
  b: '#3a2a1a', // boots
  w: '#ffffff',
  z: '#cfe3ff', // sleep marker
  o: '#8a7f6a', // old marker
  O: '#c9b98f',
  x: 'rgba(0,0,0,0.28)', // shadow
};

const HEAD = ['....hhhh....', '...hhhhhh...', '...hssssh...', '...sesses...', '...ssssss...', '....ssss....'];
const HEAD_ASLEEP = ['....hhhh....', '...hhhhhh...', '...hssssh...', '...skssks...', '...ssssss...', '....ssss....'];
const BODY = ['...tttttt...', '..tttttttt..', '..sttTTtts..', '..sttttttts.', '...tttttt...', '...pppppp...'];
const BODY_ARMS_UP = ['s..tttttt..s', 'sttttttttts.', '...tTTTTt...', '...tttttt...', '...tttttt...', '...pppppp...'];
const LEGS_STAND = ['...pp..pp...', '...pp..pp...', '...bb..bb...', '..bbb..bbb..'];
const LEGS_APART = ['..pp....pp..', '..pp....pp..', '..bb....bb..', '.bbb....bbb.'];
const LEGS_TOGETHER = ['....pppp....', '....pppp....', '....bbbb....', '...bbbbbb...'];

/** Every villager frame is 12 by 16 pixels, feet on the bottom row. */
export const VILLAGER_FRAMES = {
  stand: [...HEAD, ...BODY, ...LEGS_STAND],
  walkA: [...HEAD, ...BODY, ...LEGS_APART],
  walkB: [...HEAD, ...BODY, ...LEGS_TOGETHER],
  busy: [...HEAD, ...BODY_ARMS_UP, ...LEGS_STAND],
  sleep: [...HEAD_ASLEEP, ...BODY, ...LEGS_STAND],
} as const;

export type VillagerFrameName = keyof typeof VILLAGER_FRAMES;

export const SHADOW = ['..xxxxxxxx..', '.xxxxxxxxxx.', '..xxxxxxxx..'];

export const SLEEP_MARKER = ['zzzz', '..z.', '.z..', 'zzzz'];

/** A tiny clock face: "has not been touched in a long time". */
export const OLD_MARKER = ['.ooo.', 'oOwOo', 'oOwwo', 'oOOOo', '.ooo.'];

/** Draws a character map to a canvas at one canvas pixel per art pixel. */
export function drawPixelMap(rows: readonly string[]): HTMLCanvasElement {
  const width = Math.max(...rows.map((row) => row.length));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = rows.length;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('2D canvas is not available');
  }
  rows.forEach((row, y) => {
    [...row].forEach((char, x) => {
      const color = PALETTE[char];
      if (color) {
        context.fillStyle = color;
        context.fillRect(x, y, 1, 1);
      }
    });
  });
  return canvas;
}

/**
 * One villager frame drawn into its own canvas at `scale` canvas pixels per art pixel, for UI
 * portraits. Scaled here with smoothing off rather than by CSS, so it stays crisp even where
 * `image-rendering: pixelated` is not honoured.
 */
export function drawVillagerPortrait(frame: VillagerFrameName, scale: number): HTMLCanvasElement {
  const source = drawPixelMap(VILLAGER_FRAMES[frame]);
  const canvas = document.createElement('canvas');
  canvas.width = source.width * scale;
  canvas.height = source.height * scale;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('2D canvas is not available');
  }
  context.imageSmoothingEnabled = false;
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** A 16 by 16 grass tile with deterministic speckles, so it tiles without visible seams. */
export function drawGrassTile(): HTMLCanvasElement {
  const size = 16;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('2D canvas is not available');
  }
  context.fillStyle = '#5c9e4c';
  context.fillRect(0, 0, size, size);
  let seed = 7;
  const random = (): number => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < 28; i++) {
    context.fillStyle = random() < 0.5 ? '#4f8d41' : '#6bad58';
    context.fillRect(Math.floor(random() * size), Math.floor(random() * size), 1, 1);
  }
  // A couple of grass tufts.
  for (let i = 0; i < 2; i++) {
    const x = 2 + Math.floor(random() * 12);
    const y = 3 + Math.floor(random() * 11);
    context.fillStyle = '#3f7a35';
    context.fillRect(x, y, 1, 2);
    context.fillRect(x + 2, y, 1, 2);
    context.fillRect(x + 1, y - 1, 1, 3);
  }
  return canvas;
}
