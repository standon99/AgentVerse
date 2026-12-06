import path from 'node:path';
import { Img } from './img.mjs';
import { outlineOutside } from './pixel.mjs';
import { PROJECT_CREDIT } from '../runtime/licences.mjs';

function saveStrip(outDir, files, id, frames, frameMs, offset) {
  const { w, h } = frames[0];
  const strip = new Img(w * frames.length, h);
  frames.forEach((frame, i) => strip.drawAll(frame, i * w, 0));
  const file = `world/building-animations/${id}.png`;
  strip.save(path.join(outDir, file));
  files[file] = {
    kind: 'building-animation', origin: 'project',
    credits: [{ ...PROJECT_CREDIT, sources: [`drawn in code: tools/asset-pipeline/lib/building-animations.mjs (${id})`] }],
  };
  return { id, file, frames: frames.length, frameSize: [w, h], frameMs, offset };
}

export function flutter(outDir, files, id, cloth, x, y, hanging, outline) {
  // Two pixels of travel plus one for the outline on the moving axis.
  const px = hanging ? 3 : 1, py = hanging ? 1 : 3;
  const length = hanging ? cloth.h : cloth.w;
  const frames = Array.from({ length: 4 }, (_, i) => {
    const frame = new Img(cloth.w + 2 * px, cloth.h + 2 * py);
    for (let n = 0; n < length; n++) {
      // The wave travels away from the attachment. Ramp up from the fixed edge.
      const phase = (n / (length - 1) - i / 4) * 2 * Math.PI;
      const shift = Math.round(2 * Math.min(1, Math.max(0, n - 1) / (length * 0.5)) * Math.sin(phase));
      if (hanging) frame.draw(cloth, 0, n, cloth.w, 1, px + shift, py + n);
      else frame.draw(cloth, n, 0, 1, cloth.h, px + n, py + shift);
    }
    return outlineOutside(frame, outline);
  });
  return saveStrip(outDir, files, id, frames, 180, [x - px, y - py]);
}

export function chimneySmoke(outDir, files, pal) {
  const greys = [pal('stone', 2), pal('stone', 3), pal('stone', 4)];
  const frames = Array.from({ length: 6 }, (_, i) => {
    const frame = new Img(16, 32);
    const cx = 6 + i, cy = 28 - 4 * i;
    for (let y = cy - 4; y <= cy + 3; y++) for (let x = cx - 4; x <= cx + 4; x++) {
      const dx = x - cx, dy = y - cy;
      const edge = ((dx + dy * 0.25) / (3.2 + i * 0.15)) ** 2 + (dy / 3.9) ** 2;
      if (edge > 1 || (x * 3 + y * 5) % 11 < i + (edge > 0.65 ? 2 : 0)) continue;
      frame.set(x, y, ...greys[dx + dy < -2 ? 2 : dx + dy > 2 ? 0 : 1], 255);
    }
    return frame;
  });
  return saveStrip(outDir, files, 'chimney_smoke', frames, 220, [-6, -32]);
}
