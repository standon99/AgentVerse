// Dev helper: crop a region of a PNG, upscale it, overlay a labelled grid so
// tile coordinates can be read off by eye. Output goes wherever -o says.
// usage: node inspect.mjs <png> [-r x,y,w,h] [-s scale] [-g grid] -o out.png
//        node inspect.mjs <png> --size      (print dimensions)
import { Img } from './lib/img.mjs';
import { drawText } from './lib/font.mjs';

const args = process.argv.slice(2);
const file = args[0];
const opt = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : d;
};
const img = Img.load(file);
if (args.includes('--size')) {
  console.log(`${img.w}x${img.h}`);
  process.exit(0);
}
const [rx, ry, rw, rh] = (opt('-r', `0,0,${img.w},${img.h}`)).split(',').map(Number);
const s = Number(opt('-s', 2));
const grid = Number(opt('-g', 32));
const bg = opt('-bg', 'checker');
const out = new Img(rw * s, rh * s);
// checker background so transparency is visible
for (let y = 0; y < out.h; y++)
  for (let x = 0; x < out.w; x++) {
    const c = bg === 'checker' ? ((((x >> 3) + (y >> 3)) & 1) ? 200 : 160) : 120;
    out.set(x, y, c, bg === 'checker' ? c : 60, c);
  }
const crop = img.crop(rx, ry, rw, rh).scale(s);
out.drawAll(crop, 0, 0);
if (grid > 0) {
  for (let gx = Math.ceil(rx / grid) * grid; gx < rx + rw; gx += grid) {
    const px = (gx - rx) * s;
    for (let y = 0; y < out.h; y++) out.blendPx(px, y, 255, 0, 0, 140);
    drawText(out, String(gx / grid), px + 2, 2, [255, 255, 0, 255]);
  }
  for (let gy = Math.ceil(ry / grid) * grid; gy < ry + rh; gy += grid) {
    const py = (gy - ry) * s;
    for (let x = 0; x < out.w; x++) out.blendPx(x, py, 255, 0, 0, 140);
    drawText(out, String(gy / grid), 2, py + 2, [0, 255, 255, 255]);
  }
}
out.save(opt('-o', 'inspect.png'));
