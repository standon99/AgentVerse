// An open book for the `read` action: a prop overlay for the villager sit animation.
// Sheet layout = the sit animation: 3 columns (sit poses 0, 1, 2) x 4 rows (n, w, s, e),
// 64x64 frames that line up with the villager's own 64x64 sit frames. Draw the frame for the
// villager's pose and direction at the villager frame's top-left, after every villager layer.
// Seen from the front or the side the book is open in the reader's hands on the lap; seen from
// behind (n) a held book would be hidden, so it lies open on the ground (poses 0, 1) or on the
// bench (pose 2) beside the reader instead. Project-made, colours from the master palette.
import { Img } from './img.mjs';
import { hexRgb } from './pixel.mjs';

const C = { o: '#2a1722', P: '#ebede9', L: '#958080', p: '#c4b59f', c: '#95381c', d: '#5e2043' };
const ART = {
  open: ['.oooooooooo.', 'oPPPPPpPPPPo', 'oPLLLPpPLLPo', 'oPPPPPpPPPPo', 'oPLLPPpPLLLo', 'occccccccccc', '.oooooooooo.'],
  side: ['.oooooo.', 'oPPpPPPo', 'oLLpPLLo', 'oPPpPPPo', 'occdccco', '.oooooo.'],
  ground: ['.oooooooo.', 'oPPPPpPPPo', 'oPLLPpPLLo', 'oPPPPpPPPo', 'occccccccc', '.oooooooo.'],
};
// [art, x, y] per direction and pose: top-left of the book inside the 64x64 frame
export const BOOK_PLACES = {
  s: [['open', 26, 48], ['open', 26, 46], ['open', 26, 42]],
  w: [['side', 19, 47], ['side', 19, 46], ['side', 18, 41]],
  n: [['ground', 41, 55], ['ground', 41, 55], ['ground', 42, 45]],
};
BOOK_PLACES.e = BOOK_PLACES.w.map(([a, x, y]) => [a, 64 - x - ART[a][0].length, y]);

export function drawBookSheet() {
  const sheet = new Img(3 * 64, 4 * 64);
  ['n', 'w', 's', 'e'].forEach((dir, row) => BOOK_PLACES[dir].forEach(([a, x, y], col) => {
    const rows = ART[a];
    rows.forEach((line, yy) => [...line].forEach((ch, xx) => {
      if (ch === '.') return;
      const px = dir === 'e' ? line.length - 1 - xx : xx; // the east book faces the other way
      sheet.set(col * 64 + x + px, row * 64 + y + yy, ...hexRgb(C[ch]), 255);
    }));
  }));
  return sheet;
}
