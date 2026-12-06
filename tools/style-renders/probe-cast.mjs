// Dev helper: render every generator villager in several poses to one sheet.
// usage: node probe-cast.mjs <lpc-generator dir> <B|C> <out.png>
import { Generator } from './lib/generator.mjs';
import { CAST_B, CAST_C, POSES, renderGenVillager } from './lib/cast-generator.mjs';
import { Img } from './lib/img.mjs';

const [root, which, out] = process.argv.slice(2);
const gen = new Generator(root);
const cast = which === 'C' ? CAST_C : CAST_B;
const poses = ['idleS', 'walker', 'fisher', 'hammerer'];
const sheet = new Img(128 * poses.length, 128 * cast.length).fill(140, 170, 110);
cast.forEach((v, i) => {
  poses.forEach((p, j) => {
    try {
      const f = renderGenVillager(gen, v, POSES[p]);
      const off = f.w === 64 ? 32 : 0;
      sheet.drawAll(f, j * 128 + off, i * 128 + off);
    } catch (e) {
      console.log(v.id, p, e.message.slice(0, 160));
    }
  });
});
sheet.scale(2).save(out);
