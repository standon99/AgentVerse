// Dev helper: LPC Revised villagers in several poses, plus a test of the
// generator hammer laid over the Revised "Legacy - Swing" frames.
// usage: node probe-revised.mjs <lpc-revised dir> <lpc-generator dir> <out.png>
import path from 'node:path';
import { Revised } from './lib/revised.mjs';
import { CAST_A, renderRevisedVillager } from './lib/cast-revised.mjs';
import { Img, load } from './lib/img.mjs';
import { HAMMER_FRAMES } from './lib/generator.mjs';

const [rroot, groot, out] = process.argv.slice(2);
const rv = new Revised(rroot);
const poses = [
  ['Idle', 's', 0], ['Walk', 'e', 2], ['Sitting', 'n', 0], ['Sitting', 'n', 1], ['Sitting', 'n', 2], ['Sitting', 's', 0], ['Sitting', 's', 1], ['Sitting', 's', 2],
  ['Legacy - Swing', 'w', 0], ['Legacy - Swing', 'w', 2], ['Legacy - Swing', 'w', 4], ['Legacy - Swing', 'w', 5],
];
const sheet = new Img(64 * poses.length, 64 * (CAST_A.length + 1)).fill(140, 170, 110);
CAST_A.forEach((v, i) => {
  poses.forEach(([anim, dir, col], j) => {
    try {
      sheet.drawAll(renderRevisedVillager(rv, v, { anim, dir, col }), j * 64, i * 64);
    } catch (e) {
      console.log(v.id, anim, e.message);
    }
  });
});
// hammer test row: smith swing frames with the generator's hammer bg/fg (128px frames, centred)
const bg = load(path.join(groot, 'spritesheets/tools/hammer/bg.png'));
const fg = load(path.join(groot, 'spritesheets/tools/hammer/fg.png'));
const smith = CAST_A[1];
for (let c = 0; c < 6; c++) {
  const big = new Img(128, 128);
  big.draw(bg, c * 128, 1 * 128, 128, 128, 0, 0);
  big.drawAll(renderRevisedVillager(rv, smith, { anim: 'Legacy - Swing', dir: 'w', col: c }), 32, 32);
  big.draw(fg, c * 128, 1 * 128, 128, 128, 0, 0);
  sheet.draw(big, 32, 32, 64, 64, c * 64, CAST_A.length * 64);
}
sheet.scale(3).save(out);
