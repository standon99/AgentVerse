// Reference villager compositor. Plain JavaScript, no dependencies, meant to
// be ported. Images are { width, height, data } with RGBA bytes (Uint8Array,
// Uint8ClampedArray or Buffer); the caller supplies a loader for part files.
//
// composeFrame(manifest, look, animation, direction, frameIndex, loadImage)
//   look = { bodyType: 'male'|'female', skin: '<body ramp>', eyes: '<eye ramp>',
//            parts: [{ part: '<part id>', colors?: { <slot>: '<ramp>' } }, ...] }
//   Returns a new image frameSize x frameSize (64, or 128 for tool animations).
//
// Rules (same as the Universal LPC generator's renderer):
//  1. Every layer of every part that exists for the body type is a draw call;
//     calls are drawn in ascending zPos (stable: ties keep look order), so a
//     layer with zPos below the body's 10 is behind the body.
//  2. A tool layer (layer.custom) draws only during its own tool animation,
//     from its own sheet at column frame.toolCol, row = direction, at (0,0).
//  3. Any other layer draws from the packed base sheet: animation frame.base,
//     column frame.col, row = sheet row + direction. In a 128px tool frame it is
//     offset by (32,32). If the layer lacks that base animation or column it is
//     skipped (the part manifest lists which animations are complete).
//  4. Recolour: for each recolour slot, colours of the slot's base ramp are
//     replaced by the chosen ramp, matching each channel within +-1. Slots of
//     material "body" follow look.skin, "eye" follows look.eyes, unless the
//     part entry sets the slot explicitly.

export function hexToRgb(h) {
  const s = h.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

export function recolorPixels(img, map) {
  const d = img.data;
  if (!map.length) return img;
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    for (let k = 0; k < map.length; k++) {
      const f = map[k][0];
      if (Math.abs(d[i] - f[0]) <= 1 && Math.abs(d[i + 1] - f[1]) <= 1 && Math.abs(d[i + 2] - f[2]) <= 1) {
        const t = map[k][1];
        d[i] = t[0]; d[i + 1] = t[1]; d[i + 2] = t[2];
        break;
      }
    }
  }
  return img;
}

// [[fromRgb, toRgb], ...] for one part entry of a look.
export function colorMapFor(manifest, part, entry, look) {
  const map = [];
  for (const slot of part.recolor || []) {
    let target = entry.colors?.[slot.slot];
    if (!target && slot.material === 'body') target = look.skin;
    if (!target && slot.material === 'eye') target = look.eyes;
    if (!target || target === slot.base) continue;
    const mat = manifest.characters.materials[slot.material];
    const from = mat.ramps[slot.base];
    const to = mat.ramps[target];
    if (!to) throw new Error(`no ${slot.material} ramp "${target}"`);
    for (let i = 0; i < from.length; i++) map.push([hexToRgb(from[i]), hexToRgb(to[i])]);
  }
  return map;
}

function blit(dst, src, sx, sy, w, h, dx, dy, map) {
  for (let y = 0; y < h; y++) {
    const syy = sy + y, dyy = dy + y;
    if (syy < 0 || syy >= src.height || dyy < 0 || dyy >= dst.height) continue;
    for (let x = 0; x < w; x++) {
      const sxx = sx + x, dxx = dx + x;
      if (sxx < 0 || sxx >= src.width || dxx < 0 || dxx >= dst.width) continue;
      const si = (syy * src.width + sxx) * 4;
      const a = src.data[si + 3];
      if (!a) continue;
      let r = src.data[si], g = src.data[si + 1], b = src.data[si + 2];
      for (let k = 0; k < map.length; k++) {
        const f = map[k][0];
        if (Math.abs(r - f[0]) <= 1 && Math.abs(g - f[1]) <= 1 && Math.abs(b - f[2]) <= 1) { [r, g, b] = map[k][1]; break; }
      }
      const di = (dyy * dst.width + dxx) * 4;
      if (a === 255) { dst.data[di] = r; dst.data[di + 1] = g; dst.data[di + 2] = b; dst.data[di + 3] = 255; continue; }
      const sa = a / 255, da = dst.data[di + 3] / 255, oa = sa + da * (1 - sa);
      dst.data[di] = Math.round((r * sa + dst.data[di] * da * (1 - sa)) / oa);
      dst.data[di + 1] = Math.round((g * sa + dst.data[di + 1] * da * (1 - sa)) / oa);
      dst.data[di + 2] = Math.round((b * sa + dst.data[di + 2] * da * (1 - sa)) / oa);
      dst.data[di + 3] = Math.round(oa * 255);
    }
  }
}

// The ordered draw calls for a frame, without touching pixels (useful for tests and for GPU renderers).
export function drawCalls(manifest, look, animation, direction, frameIndex) {
  const C = manifest.characters;
  const anim = C.animations[animation];
  if (!anim) throw new Error(`unknown animation ${animation}`);
  const frame = anim.frames[frameIndex];
  if (!frame) throw new Error(`${animation} has no frame ${frameIndex}`);
  const row = C.directions.indexOf(direction);
  if (row < 0) throw new Error(`unknown direction ${direction}`);
  const size = anim.frameSize;
  const off = (size - C.sheet.frameSize) / 2;
  const calls = [];
  look.parts.forEach((entry, order) => {
    const part = manifest.parts[entry.part];
    if (!part) throw new Error(`unknown part ${entry.part}`);
    if (!part.bodyTypes.includes(look.bodyType)) throw new Error(`${entry.part} has no ${look.bodyType} version`);
    for (const layer of part.layers) {
      if (!layer.bodyTypes.includes(look.bodyType)) continue;
      if (layer.custom) {
        if (layer.custom !== anim.tool) continue;
        calls.push({ z: layer.zPos, order, entry, part, file: layer.file, sx: frame.toolCol * size, sy: row * size, w: size, h: size, dx: 0, dy: 0 });
      } else {
        const n = layer.frames[frame.base] ?? 0;
        if (frame.col >= n) continue;
        const fs = C.sheet.frameSize;
        const sheetRow = C.sheet.animations[frame.base].row + row;
        calls.push({ z: layer.zPos, order, entry, part, file: layer.file, sx: frame.col * fs, sy: sheetRow * fs, w: fs, h: fs, dx: off, dy: off });
      }
    }
  });
  calls.sort((a, b) => a.z - b.z || a.order - b.order);
  return { size, calls };
}

export function composeFrame(manifest, look, animation, direction, frameIndex, loadImage) {
  const { size, calls } = drawCalls(manifest, look, animation, direction, frameIndex);
  const out = { width: size, height: size, data: new Uint8Array(size * size * 4) };
  for (const c of calls) blit(out, loadImage(c.file), c.sx, c.sy, c.w, c.h, c.dx, c.dy, colorMapFor(manifest, c.part, c.entry, look));
  return out;
}

// A look plus a tool part (tools are not part of looks; the action adds one).
// toolId defaults to the first tool whose `actions` include the animation;
// tool_axe is shared by tool.axe (chop) and tool.pickaxe (mine), so pass the id.
export function withTool(manifest, look, animation, toolId) {
  const id = toolId || Object.keys(manifest.parts).find((k) => manifest.parts[k].actions?.includes(animation));
  if (!id) return look;
  if (!manifest.parts[id]?.actions?.includes(animation)) throw new Error(`${id} is not a tool for ${animation}`);
  return { ...look, parts: [...look.parts, { part: id }] };
}
