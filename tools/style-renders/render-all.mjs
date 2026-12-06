// Render the three candidate styles, the comparison sheet, the character
// lineup and per-style CREDITS files.
//
// usage: node render-all.mjs --generator <lpc-generator dir> --revised <lpc-revised dir> [--out <dir>] [--scale 3]
//   or set LPC_GENERATOR / LPC_REVISED / ART_RENDERS_OUT.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Img, load } from './lib/img.mjs';
import { Generator } from './lib/generator.mjs';
import { Revised } from './lib/revised.mjs';
import { CAST_B, CAST_C, POSES, renderGenVillager } from './lib/cast-generator.mjs';
import { CAST_A, POSES_A, renderRevisedVillager } from './lib/cast-revised.mjs';
import { renderScene, W, H } from './lib/scene.mjs';
import { drawText } from './lib/font.mjs';
import { lockWarm, WARM_PALETTE } from './lib/palette.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, env, d) => {
  const i = process.argv.indexOf(k);
  return i >= 0 ? process.argv[i + 1] : process.env[env] || d;
};
const GEN = arg('--generator', 'LPC_GENERATOR');
const REV = arg('--revised', 'LPC_REVISED');
const OUT = path.resolve(arg('--out', 'ART_RENDERS_OUT', path.join(here, '..', '..', 'art-renders')));
const SCALE = Number(arg('--scale', 'ART_RENDERS_SCALE', 3));
if (!GEN || !REV) {
  console.error('usage: node render-all.mjs --generator <dir> --revised <dir> [--out <dir>]');
  process.exit(1);
}
fs.mkdirSync(OUT, { recursive: true });

const HAMMER_REST_COL = 0;
const SLOT = { fisher: 'fisher', hammerer: 'hammerer', walker: 'walker', speaker: 'speaker' };
const slotFor = (v, i) => SLOT[v.role] || (v.id === 'idler' ? 'idle' : 'idle2');
const SCENE_POSE = { idle: { anim: 'idle', dir: 'w', col: 0 }, idle2: { anim: 'idle', dir: 's', col: 0 } };

// Leftmost opaque pixel of a west-facing rod frame = the rod tip.
function rodTip(frame) {
  for (let x = 0; x < frame.w; x++) for (let y = 0; y < frame.h; y++) if (frame.data[frame.idx(x, y) + 3] > 0) return [x, y];
  return null;
}

// ---------- style A: LPC Revised characters ----------
function styleA() {
  const rv = new Revised(REV);
  const gen = new Generator(GEN); // only for the CC0 shadow and the hammer overlay
  const shadowDef = gen.def('body/shadow.json');
  const shadowFile = path.join(gen.root, 'spritesheets/shadow/adult/idle.png');
  gen.record(shadowDef, 'shadow/adult/', shadowFile);
  const shadow = load(shadowFile).crop(0, 2 * 64, 64, 64);
  const hammerDef = gen.def('tools/tool_hammer.json');
  const villagers = {};
  for (const v of CAST_A) {
    const slot = slotFor(v);
    let pose = POSES_A[v.role];
    if (slot === 'idle') pose = { anim: 'Idle', dir: 'w', col: 0 };
    if (slot === 'idle2') pose = { anim: 'Idle', dir: 's', col: 0 };
    if (v.role === 'fisher') pose = { anim: 'Sitting', dir: 'w', col: 1 };
    let frame = renderRevisedVillager(rv, v, pose);
    if (v.role === 'hammerer') {
      // LPC Revised has no tools. The generator hammer (OGA-BY) does not line up with the
      // Revised "Legacy - Swing" arm in any raised frame, so she holds it at rest (hammer
      // frame 0 over swing frame 3, picked by eye from every combination).
      const bg = load(path.join(gen.root, 'spritesheets/tools/hammer/bg.png'));
      const fg = load(path.join(gen.root, 'spritesheets/tools/hammer/fg.png'));
      gen.record(hammerDef, 'tools/hammer/bg', path.join(gen.root, 'spritesheets/tools/hammer/bg.png'));
      gen.record(hammerDef, 'tools/hammer/fg', path.join(gen.root, 'spritesheets/tools/hammer/fg.png'));
      const big = new Img(128, 128);
      big.draw(bg, HAMMER_REST_COL * 128, 128, 128, 128, 0, 0);
      big.drawAll(frame, 32, 32);
      big.draw(fg, HAMMER_REST_COL * 128, 128, 128, 128, 0, 0);
      frame = big;
    }
    villagers[slot] = { frame, shadow: v.role === 'fisher' ? null : shadow };
  }
  const img = renderScene(rv, 'spring', villagers);
  const lineup = CAST_A.map((v) => renderRevisedVillager(rv, v, { anim: 'Idle', dir: 's', col: 0 }));
  return { img, lineup, credits: { rv, gen }, shadow };
}

// ---------- styles B and C: generator characters ----------
function styleGen(cast, season, lock) {
  const rv = new Revised(REV);
  const gen = new Generator(GEN);
  const villagers = {};
  for (const v of cast) {
    const slot = slotFor(v);
    let pose = POSES[v.role];
    if (v.role === 'fisher') pose = { anim: 'tool_rod', dir: 'w', col: 6 };
    if (slot === 'idle' || slot === 'idle2') pose = SCENE_POSE[slot];
    const frame = renderGenVillager(gen, v, pose);
    villagers[slot] = { frame, rodTip: v.role === 'fisher' ? rodTip(frame) : null };
  }
  const img = renderScene(rv, season, villagers, { lock });
  const lineup = cast.map((v) => renderGenVillager(gen, v, { anim: 'idle', dir: 's', col: 0 }));
  return { img, lineup, credits: { rv, gen } };
}

// ---------- credits ----------
function writeCredits(style, title, notes, { rv, gen }) {
  const L = [];
  L.push(`# Credits: style ${style}`, '', title, '');
  L.push(...notes, '');
  L.push('Every file below was composited (unmodified except for palette recolouring, cropping and placement) into this render.', '');
  if (rv.used.size) {
    L.push('## LPC Revised (ElizaWy and contributors)', '');
    L.push('Source: https://github.com/ElizaWy/LPC. Pack licence statement (top-level Credits.txt): "This pack is licensed OGA-BY 3.0"; README: "CC-BY-3.0 or OGA-by 3.0". Per-asset licence below is copied from the Credits.txt entry named.', '');
    L.push('| File | Credits entry | Artists | Licence | Sources |', '|---|---|---|---|---|');
    for (const [f, c] of [...rv.used].sort()) {
      L.push(`| ${f} | ${c.creditsFile}: ${c.entry} | ${c.artists} | ${c.licence} | ${(c.sources || []).join(' ') || 'https://github.com/ElizaWy/LPC'} |`);
    }
    L.push('');
  }
  if (gen.used.size) {
    L.push('## Universal LPC Spritesheet Character Generator parts', '');
    L.push('Source: https://github.com/liberatedpixelcup/Universal-LPC-Spritesheet-Character-Generator (credits copied from each part\'s sheet definition). "Licence options" lists every licence the authors offer; "Used under" is the attribution-only option(s) this render relies on.', '');
    L.push('| File | Part (definition) | Authors | Licence options | Used under | URLs |', '|---|---|---|---|---|---|');
    for (const [f, c] of [...gen.used].sort()) {
      L.push(`| ${f} | ${c.part} (${c.def}) | ${c.authors.join(', ')} | ${c.licences.join(', ')} | ${c.chosen.join(', ')} | ${c.urls.join(' ')} |`);
    }
    L.push('');
  }
  fs.writeFileSync(path.join(OUT, `CREDITS-${style}.md`), L.join('\n'));
}

// ---------- run ----------
const A = styleA();
A.img.scale(SCALE).save(path.join(OUT, 'style-a-revised.png'));
writeCredits('a-revised', 'Style A "Revised": LPC Revised characters, spring terrain, LPC Revised buildings and props.', [
  '- Code-drawn, not from any asset: the speech bubble and its 5x7 font.',
  '- Borrowed from the generator (attribution-licensed): the drop shadow (CC0) and the hammer overlay, because LPC Revised has no tools.',
], A.credits);

const B = styleGen(CAST_B, 'summer', null);
B.img.scale(SCALE).save(path.join(OUT, 'style-b-generator.png'));
writeCredits('b-generator', 'Style B "Generator villagers": generator adult bodies and parts, LPC Revised summer terrain, buildings and props.', [
  '- Code-drawn, not from any asset: the speech bubble and its 5x7 font.',
  '- Palette recolouring uses the generator\'s own palette_definitions (ulpc ramps).',
], B.credits);

const C = styleGen(CAST_C, 'autumn', lockWarm);
C.img.scale(SCALE).save(path.join(OUT, 'style-c-small-folk.png'));
writeCredits('c-small-folk', `Style C "Small folk, warm palette": generator child and teen bodies, LPC Revised autumn terrain, the whole frame remapped to a fixed ${WARM_PALETTE.length}-colour warm palette defined in code.`, [
  `- Code-drawn, not from any asset: the speech bubble, its 5x7 font, and the ${WARM_PALETTE.length}-colour warm palette (tools/style-renders/lib/palette.mjs).`,
  '- Child bodies have no fishing or hammer animation, so the fisher and the smith are teen bodies.',
], C.credits);

// comparison: stacked at 2x with corner labels
{
  const k = 2;
  const pad = 8;
  const cmp = new Img(W * k + pad * 2, (H * k + pad) * 3 + pad).fill(28, 24, 30);
  [[A.img, 'A'], [B.img, 'B'], [C.img, 'C']].forEach(([im, label], i) => {
    const x = pad, y = pad + i * (H * k + pad);
    cmp.drawAll(im.scale(k), x, y);
    cmp.fillRect(x + 6, y + 6, 30, 38, 28, 24, 30, 230);
    drawText(cmp, label, x + 11, y + 11, [255, 246, 220, 255], { scale: 4 });
  });
  cmp.save(path.join(OUT, 'comparison.png'));
}

// lineup: each style's villagers facing the viewer, idle frame, 4x, plain background
{
  const k = 4;
  const cell = 48; // frame width cropped to the middle 48px; rows are 62px tall so tall hair fits
  const rowH = 62;
  const rows = [['A', A.lineup.map((f) => withShadow(f, A.shadow))], ['B', B.lineup], ['C', C.lineup.map((f) => lockWarm(f))], ['C raw', C.lineup]];
  const labelW = 40;
  const out = new Img(labelW + cell * 6 + 8, rows.length * (rowH + 4) + 4).fill(214, 206, 188);
  rows.forEach(([label, frames], i) => {
    const y = 4 + i * (rowH + 4);
    drawText(out, label, 4, y + rowH / 2 - 4, [60, 44, 50, 255]);
    frames.forEach((f, j) => out.draw(f, 8, 2, cell, rowH, labelW + j * cell, y));
  });
  out.scale(k).save(path.join(OUT, 'character-lineup.png'));
}

function withShadow(frame, shadow) {
  const o = new Img(64, 64);
  o.drawAll(shadow, 0, 0);
  o.drawAll(frame, 0, 0);
  return o;
}

console.log(`wrote renders to ${OUT}`);
console.log(`warm palette: ${WARM_PALETTE.length} colours`);
