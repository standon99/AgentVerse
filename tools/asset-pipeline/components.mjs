// Dev helper: list opaque connected components (8-connected, alpha > 8) of a
// PNG as bounding boxes, optionally inside a region, and draw them numbered.
// usage: node components.mjs <png> [-r x,y,w,h] [-min 20] [-o out.png]
import { Img } from './lib/img.mjs';
import { drawText } from './lib/font.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const img = Img.load(args[0]);
const [rx, ry, rw, rh] = opt('-r', `0,0,${img.w},${img.h}`).split(',').map(Number);
const min = Number(opt('-min', 20));
const seen = new Uint8Array(img.w * img.h);
const comps = [];
for (let y = ry; y < ry + rh; y++)
  for (let x = rx; x < rx + rw; x++) {
    const i = y * img.w + x;
    if (seen[i] || img.data[i * 4 + 3] <= 8) continue;
    let x0 = x, y0 = y, x1 = x, y1 = y, n = 0;
    const st = [i];
    seen[i] = 1;
    while (st.length) {
      const j = st.pop();
      const cx = j % img.w, cy = (j / img.w) | 0;
      n++;
      if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx, ny = cy + dy;
        if (nx < rx || ny < ry || nx >= rx + rw || ny >= ry + rh) continue;
        const k = ny * img.w + nx;
        if (!seen[k] && img.data[k * 4 + 3] > 8) { seen[k] = 1; st.push(k); }
      }
    }
    if (n >= min) comps.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, n });
  }
comps.forEach((c, i) => console.log(`${i}: ${c.x},${c.y},${c.w},${c.h}  (${c.n}px)`));
if (args.includes('-o')) {
  const s = 3;
  const out = new Img(rw * s, rh * s).fill(150, 150, 150);
  out.drawAll(img.crop(rx, ry, rw, rh).scale(s), 0, 0);
  comps.forEach((c, i) => drawText(out, String(i), (c.x - rx) * s + 2, (c.y - ry) * s + 2, [255, 0, 0, 255], { scale: 2 }));
  out.save(opt('-o'));
}
