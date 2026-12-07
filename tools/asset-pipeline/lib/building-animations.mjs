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

export function forgeFire(outDir, files, pal, offset, width, height) {
  const soot = pal('cloth_warm', 0);
  const mortar = pal('roof_red', 0);
  const shadow = pal('wood', 1);
  const brick = pal('brick', 0);
  const char = pal('wood', 0);
  const coal = pal('roof_red', 1);
  const heat = [
    pal('cloth_warm', 2), pal('cloth_warm', 3), pal('sand', 0),
    pal('sand', 1), pal('highlight', 1),
  ];
  const center = Math.floor(width / 2);
  const base = height - 4;
  const tongues = [
    { x: -7, radius: 5, phase: 0, reaches: [9, 10, 9, 8, 7, 7, 8, 8] },
    { x: -1, radius: 6, phase: 2, reaches: [11, 12, 13, 12, 10, 10, 10, 11] },
    { x: 5, radius: 6, phase: 5, reaches: [8, 8, 9, 10, 12, 11, 10, 9] },
  ];
  const count = 8;
  const frames = Array.from({ length: count }, (_, index) => {
    const frame = new Img(width, height).fill(...soot);
    // Stagger the brick joints and let the hearth light reach the lower courses.
    for (let y = 2; y < height - 2; y++) {
      for (let x = 2; x < width - 2; x++) {
        const distance = Math.abs(x - center);
        const course = Math.floor((y - 2) / 4);
        const joint = y % 4 === 1 || (x + 4 * course) % 9 === 0;
        const lit = y >= 7 + Math.floor(distance / 5);
        const face = lit ? (y >= 10 ? brick : shadow) : char;
        frame.set(x, y, ...(joint ? (lit ? mortar : soot) : face));
      }
    }
    frame.fillRect(1, height - 3, width - 2, 2, ...shadow);

    // Broken rows give each charred log an irregular top edge and a dark underside.
    for (const [x, y, length] of [[-19, -1, 17], [3, -1, 16], [-10, 1, 24]]) {
      frame.fillRect(center + x + 1, base + y - 1, length - 3, 1, ...shadow);
      frame.fillRect(center + x, base + y, length, 1, ...char);
      frame.fillRect(center + x + 2, base + y + 1, length - 3, 1, ...soot);
      for (let grain = 3; grain < length - 2; grain += 5) {
        frame.fillRect(center + x + grain, base + y - 1, 2, 1, ...coal);
      }
    }
    const embers = [[-16, 0], [-13, 1], [-11, 1], [-6, 2], [-3, 1],
      [1, 2], [5, 2], [8, 1], [12, 0], [14, 1], [17, 0]];
    embers.forEach(([x, y], ember) => {
      const pulse = (index + 3 * ember) % count;
      frame.set(center + x, base + y, ...(pulse < 2 ? heat[1] : pulse < 6 ? heat[0] : coal));
    });

    // Merge overlapping tongues by keeping the hottest colour at each pixel.
    const flame = new Uint8Array(width * height);
    for (const { x, radius, phase, reaches } of tongues) {
      const length = reaches[index];
      const wave = (index + phase) * 2 * Math.PI / count;
      for (let rise = 0; rise < length; rise++) {
        const t = rise / (length - 1);
        const bend = Math.round(t * (2 * Math.sin(wave) + 2 * t * Math.cos(wave - 3 * t)));
        const half = Math.round(radius * (1 - t) ** 1.3);
        for (let across = -half; across <= half; across++) {
          const depth = half - Math.abs(across);
          const colour = 1 + Math.min(depth, rise < 6 ? 3 : 1);
          const pixel = (base - rise) * width + center + x + bend + across;
          flame[pixel] = Math.max(flame[pixel], colour);
        }
      }
    }
    flame.forEach((colour, pixel) => {
      if (colour) frame.set(pixel % width, Math.floor(pixel / width), ...heat[colour - 1]);
    });
    for (const [x, rise] of [[-5, 1], [-4, 1], [0, 2], [4, 1], [5, 1]]) {
      frame.set(center + x, base - rise, ...heat[4]);
    }

    // A curled tip pinches off on the falling beat. The last pixel cools as it rises.
    if (index === 3) frame.fillRect(center - 4, 2, 2, 1, ...heat[1]);
    if (index === 4) frame.set(center - 5, 1, ...heat[0]);
    if (index >= 5 && index <= 6) {
      frame.set(center + 10 + (index - 5), 5 - (index - 5), ...heat[6 - index]);
    }
    return frame;
  });
  return saveStrip(outDir, files, 'forge_fire', frames, 120, offset);
}
