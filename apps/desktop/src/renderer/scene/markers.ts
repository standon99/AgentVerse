/**
 * Status markers drawn over villagers' heads: the sleep "z" of a dormant conversation and the
 * small clock of a villager untouched for a long time; and the ring under a villager a carried
 * one is held over. Tiny pixel maps drawn in code, coloured
 * from the UI theme so they match the bubbles and panels. Each character is one art pixel;
 * '.' is transparent.
 */

const SLEEP = ['oooooo', 'oZZZZo', 'oooZoo', 'ooZooo', 'oZZZZo', 'oooooo'];
const OLD = ['.ooooo.', 'oPPPPPo', 'oPPkPPo', 'oPPkkPo', 'oPPPPPo', '.ooooo.'];
/** An oval ring in the go colour under the villager a carried one is held over, to share context with it. */
const TARGET = [
  '...ooooooooooo...',
  '.oooAAAAAAAAAooo.',
  'ooAAA.......AAAoo',
  'oAA...........AAo',
  'ooAAA.......AAAoo',
  '.oooAAAAAAAAAooo.',
  '...ooooooooooo...',
];

/** Pixel map characters and the theme variables they take their colour from. */
const COLOURS: Readonly<Record<string, string>> = {
  o: '--c-ink',
  Z: '--c-paper-hi',
  P: '--c-paper',
  k: '--c-ink',
  A: '--c-accent-hi',
};

/** Art pixels per marker pixel, so a marker reads at the same scale as the 64-pixel villagers. */
const MARKER_SCALE = 2;

export const MARKER_SLEEP = 'marker:sleep';
export const MARKER_OLD = 'marker:old';
export const MARKER_TARGET = 'marker:target';

/** The markers as canvases, by the names the scene asks the sprite atlas for. */
export function drawMarkers(style: CSSStyleDeclaration): Map<string, HTMLCanvasElement> {
  return new Map([
    [MARKER_SLEEP, drawPixelMap(SLEEP, style)],
    [MARKER_OLD, drawPixelMap(OLD, style)],
    [MARKER_TARGET, drawPixelMap(TARGET, style)],
  ]);
}

function drawPixelMap(rows: readonly string[], style: CSSStyleDeclaration): HTMLCanvasElement {
  const width = Math.max(...rows.map((row) => row.length));
  const canvas = document.createElement('canvas');
  canvas.width = width * MARKER_SCALE;
  canvas.height = rows.length * MARKER_SCALE;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('2D canvas is not available');
  }
  rows.forEach((row, y) => {
    [...row].forEach((char, x) => {
      const variable = COLOURS[char];
      if (variable) {
        context.fillStyle = style.getPropertyValue(variable).trim() || 'black';
        context.fillRect(x * MARKER_SCALE, y * MARKER_SCALE, MARKER_SCALE, MARKER_SCALE);
      }
    });
  });
  return canvas;
}
