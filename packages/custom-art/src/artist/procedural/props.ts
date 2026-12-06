// Small things: flags, signposts, lamps, crate and barrel stacks, market carts.

import type { SeededRandom } from '@agent-village/sim';
import { OUTLINE_INDEX } from '../../kit/palette.js';
import { between, pickOne, type Archetype, type DrawContext } from './archetype.js';
import { CLOTHS, FESTIVE_CLOTHS, MATERIALS, type ClothName } from './materials.js';
import { cylinderLight, sphereLight, tone, type Material, type Painter } from './painter.js';
import { designCloth, drawCloth, drawPole } from './parts.js';

/** How each pattern reads in a sentence: before the colours ("striped") or after the noun ("with a cross"). */
const PATTERN_WORDING: Readonly<Record<string, { before?: string; after?: string }>> = {
  solid: {}, hstripes: { before: 'striped' }, vstripes: { before: 'tricolour' }, cross: { after: 'a cross' }, saltire: { after: 'a saltire' },
  chevron: { after: 'a chevron' }, border: { after: 'a border' }, quarters: { before: 'quartered' }, diagonal: { before: 'diagonally split' },
};

// ---- Flag --------------------------------------------------------------------------------------

export const FLAG: Archetype = {
  id: 'flag',
  name: 'Flag',
  keywords: ['flag', 'banner', 'pennant', 'standard', 'flagpole', 'ensign', 'gonfalon', 'streamer', 'colours'],
  related: ['pole', 'mast', 'emblem', 'crest', 'heraldry', 'nation', 'team', 'guild', 'clan', 'sign'],
  rank: 2,
  footprints: [{ w: 1, h: 1 }],
  defaultFootprint: { w: 1, h: 1 },
  canvasSize: (_f, style) => (style.scale === 'big' ? 'tall' : 'standard'),
  category: 'decoration',
  blocksMovement: () => false,
  build: () => ({ instant: true }),
  tags: ['flag'],
  draw(p, ctx) {
    const { rng, height, ground, style } = ctx;
    const hanging = style.words.has('banner') && !style.words.has('flag') ? rng.chance(0.7) : rng.chance(0.15);
    const design = designCloth(rng, style.words, style.flag?.cloths ?? style.cloths, !hanging);
    const top = between(rng, 5, Math.max(6, Math.round(height * 0.14)));
    const poleX = hanging ? 15 : between(rng, 8, 11);
    drawFlagBase(p, rng, poleX, ground);
    drawPole(p, poleX, top + 2, ground - 3);
    // Finial: a ball, a spear tip or a ring.
    const finial = pickOne(rng, ['ball', 'spear', 'ball'] as const);
    const gold = MATERIALS.gold;
    if (finial === 'ball') p.blob(poleX + 0.5, top, 2, 2, gold);
    else p.polygon([[poleX + 0.5, top - 3], [poleX + 2.5, top + 2], [poleX - 1.5, top + 2]], (x) => tone(MATERIALS.steel, x <= poleX ? 1 : 0.5));
    if (hanging) {
      const bw = between(rng, 11, 15) | 1;
      const bh = between(rng, 16, 24);
      const x0 = poleX + 1 - Math.floor(bw / 2);
      p.box({ x0: x0 - 2, y0: top + 4, x1: x0 + bw + 1, y1: top + 5 }, MATERIALS.darkWood);
      drawCloth(p, rng, x0, top + 6, bw, bh, { ...design, shape: 'rect' }, { wave: false, hanging: true });
    } else {
      const fw = between(rng, 13, Math.min(19, 30 - (poleX + 2)));
      const fh = between(rng, 9, 13);
      drawCloth(p, rng, poleX + 2, top + 3, fw, fh, design);
    }
    const colours = design.cloths.slice(0, design.pattern === 'solid' ? 1 : design.pattern === 'vstripes' ? 3 : 2).join(' and ');
    const wording = PATTERN_WORDING[design.pattern] ?? {};
    const noun = hanging ? 'banner' : design.shape === 'pennant' ? 'pennant' : 'flag';
    const emblemWord = design.emblem === 'none' ? undefined : `a ${design.emblem === 'disc' ? 'sun' : design.emblem}`;
    const extras = [wording.after, emblemWord].filter((x): x is string => x !== undefined);
    const withText = extras.length > 0 ? ` with ${extras.join(' and ')}` : '';
    const before = wording.before !== undefined ? `${wording.before} ` : '';
    return { noun: `${colours} ${noun}`, variant: `${design.pattern} ${design.shape}${withText}`, description: `A ${colours} ${before}${noun}${withText}, on a pole; it marks a place or a claim.` };
  },
};

function drawFlagBase(p: Painter, rng: SeededRandom, poleX: number, ground: number): void {
  const kind = pickOne(rng, ['mound', 'block', 'feet'] as const);
  if (kind === 'mound') {
    p.ellipse(poleX + 0.5, ground - 2, 6, 2.5, (nx, ny) => tone(MATERIALS.stone, 0.75 - nx * 0.4 - ny * 0.2));
  } else if (kind === 'block') {
    p.box({ x0: poleX - 3, y0: ground - 5, x1: poleX + 4, y1: ground }, MATERIALS.stone, { light: (u, v) => (v < 0.3 ? 1 : 0.8 - u * 0.6) });
  } else {
    p.line(poleX - 4, ground, poleX, ground - 4, OUTLINE_INDEX);
    p.line(poleX + 5, ground, poleX + 1, ground - 4, OUTLINE_INDEX);
    p.box({ x0: poleX - 5, y0: ground - 2, x1: poleX + 6, y1: ground }, MATERIALS.wood);
  }
}

// ---- Signpost ----------------------------------------------------------------------------------

export const SIGNPOST: Archetype = {
  id: 'signpost',
  name: 'Signpost',
  keywords: ['signpost', 'sign', 'signs', 'waymarker', 'fingerpost', 'noticeboard', 'board', 'direction', 'directions', 'milestone'],
  related: ['road', 'path', 'crossroads', 'notice', 'map', 'arrow', 'marker', 'welcome', 'name'],
  rank: 3,
  footprints: [{ w: 1, h: 1 }],
  defaultFootprint: { w: 1, h: 1 },
  canvasSize: () => 'standard',
  category: 'infrastructure',
  blocksMovement: () => false,
  build: () => ({ instant: true }),
  tags: ['sign'],
  draw(p, ctx) {
    const { rng, ground, style } = ctx;
    const wood = style.material === 'darkWood' || style.words.has('dark') ? MATERIALS.darkWood : style.material === 'paleWood' ? MATERIALS.paleWood : MATERIALS.wood;
    const boards = between(rng, 1, 3);
    const top = ground - between(rng, 34, 44);
    const px = 15;
    // Stones and a grass tuft round the foot.
    for (let i = 0; i < 3; i++) p.blob(px - 4 + i * 4 + rng.int(-1, 2), ground - 1, 2, 1.5, MATERIALS.stone);
    p.part({ x0: px - 1, y0: top, x1: px + 2, y1: ground - 1 }, (x, y) => x >= px - 1 && x <= px + 2 && y >= top && y <= ground - 1, (x) => tone(wood, x === px ? 0.9 : 0.4));
    // A little cap: a pyramid roof or a round knob.
    if (rng.chance(0.6)) p.polygon([[px + 0.5, top - 4], [px + 4, top + 1], [px - 3, top + 1]], (x) => tone(MATERIALS.roofRed, x <= px ? 0.9 : 0.4));
    else p.blob(px + 0.5, top - 1, 2, 2, wood);
    let y = top + 4;
    const pointLeft: boolean[] = [];
    for (let i = 0; i < boards; i++) {
      const left = i === 0 ? rng.chance(0.5) : !(pointLeft[i - 1] ?? false);
      pointLeft.push(left);
      const bw = between(rng, 15, 20);
      const bh = between(rng, 6, 8);
      const x0 = left ? Math.max(1, px + 3 - bw) : px - 2;
      const x1 = left ? px + 3 : Math.min(30, px - 2 + bw);

      const mid = y + (bh - 1) / 2;
      const inside = (x: number, yy: number): boolean => {
        if (yy < y || yy > y + bh - 1) return false;
        const fromTip = left ? x - x0 : x1 - x;
        if (fromTip < 0 || x < x0 || x > x1) return false;
        return fromTip >= Math.abs(yy - mid) * 0.9;
      };
      p.part({ x0, y0: y, x1, y1: y + bh }, inside, (x, yy) => tone(wood, yy === y + 1 ? 1 : 0.75 - ((x - x0) / Math.max(1, x1 - x0)) * 0.3));
      // Lettering: two rows of short strokes in the dark wood.
      for (let row = 0; row < (bh >= 7 ? 2 : 1); row++) {
        const ly = y + 2 + row * 2;
        let x = (left ? x0 + 4 : x0 + 3) + rng.int(0, 2);
        const end = left ? x1 - 3 : x1 - 4;
        while (x < end) {
          const len = between(rng, 2, 4);
          for (let k = 0; k < len && x + k < end; k++) p.paint(x + k, ly, tone(wood, 0));
          x += len + 1;
        }
      }
      y += bh + between(rng, 1, 3);
    }
    const noun = boards === 1 ? 'signpost' : `signpost with ${boards} arms`;
    return { noun, variant: `${boards} board${boards === 1 ? '' : 's'}`, description: `A wooden ${noun} pointing the way; it helps villagers and visitors find their way about.` };
  },
};

// ---- Lamp and brazier --------------------------------------------------------------------------

export const LAMP: Archetype = {
  id: 'lamp',
  name: 'Lamp or brazier',
  keywords: ['lamp', 'lamppost', 'lantern', 'streetlight', 'brazier', 'torch', 'firepit', 'beacon', 'light'],
  related: ['fire', 'campfire', 'candle', 'flame', 'glow', 'night', 'lighting', 'bonfire', 'hearth', 'post'],
  rank: 3,
  footprints: [{ w: 1, h: 1 }],
  defaultFootprint: { w: 1, h: 1 },
  canvasSize: () => 'standard',
  category: 'infrastructure',
  blocksMovement: () => false,
  build: () => ({ instant: true }),
  tags: ['light'],
  draw(p, ctx) {
    const { rng, ground, style } = ctx;
    const w = style.words;
    const kind = w.has('brazier') || w.has('firepit') || w.has('fire') || w.has('bonfire') || w.has('campfire') ? 'brazier' : w.has('torch') ? 'torch' : w.has('lantern') || w.has('lamp') || w.has('lamppost') || w.has('streetlight') ? pickOne(rng, ['post', 'crook'] as const) : pickOne(rng, ['post', 'crook', 'brazier', 'torch'] as const);
    const metal = style.material === 'gold' || style.material === 'bronze' ? MATERIALS[style.material] : MATERIALS.iron;
    if (kind === 'brazier') {
      const stoneBowl = style.material === 'stone' || rng.chance(0.35);
      const bowlY = ground - between(rng, 9, 14);
      if (stoneBowl) {
        p.box({ x0: 12, y0: bowlY + 3, x1: 19, y1: ground }, MATERIALS.stone, { light: (u, v) => (v < 0.15 ? 1 : 0.85 - u * 0.7) });
      } else {
        for (const [dx, ex] of [[-3, -6], [3, 6], [0, 0]] as const) p.line(15.5 + dx, bowlY + 3, 15.5 + ex, ground, dx === 0 ? tone(metal, 0.2) : OUTLINE_INDEX);
      }
      p.ellipse(15.5, bowlY + 1, 7, 3.5, (nx, ny) => (ny < -0.2 ? tone(MATERIALS.fire, 0.15) : tone(stoneBowl ? MATERIALS.stone : metal, 0.85 - nx * 0.5)));
      drawFlames(p, rng, 15.5, bowlY, 6, between(rng, 12, 17));
      return { noun: `${stoneBowl ? 'stone' : 'iron'} brazier`, variant: 'brazier', description: `A ${stoneBowl ? 'stone' : 'iron'} brazier with a crackling fire; it lights and warms the square at night.` };
    }
    if (kind === 'torch') {
      const top = ground - between(rng, 26, 34);
      drawPole(p, 15, top, ground - 1);
      p.box({ x0: 13, y0: top - 1, x1: 18, y1: top + 4 }, MATERIALS.soil, { light: (u) => 0.9 - u * 0.7 });
      drawFlames(p, rng, 15.5, top - 1, 4, between(rng, 9, 12));
      p.box({ x0: 12, y0: ground - 2, x1: 19, y1: ground }, MATERIALS.stone);
      return { noun: 'standing torch', variant: 'torch', description: 'A tall standing torch with a living flame; it lights a path or a gate at night.' };
    }
    const postTop = ground - between(rng, 30, 40);
    const x = 15;
    // Base: a stepped foot.
    p.box({ x0: x - 3, y0: ground - 3, x1: x + 4, y1: ground }, metal, { light: (u) => 0.85 - u * 0.7 });
    p.part({ x0: x - 1, y0: postTop, x1: x + 2, y1: ground - 3 }, (px, py) => px >= x - 1 && px <= x + 2 && py >= postTop && py <= ground - 3, (px) => tone(metal, px === x ? 0.95 : 0.35), { openBottom: true });
    let lx = x + 0.5;
    let ly = postTop - 11;
    if (kind === 'crook') {
      // A curled arm out to the right, the lantern hanging from it.
      const armY = postTop - 2;
      p.rect(x, armY, x + 8, armY + 1, tone(metal, 0.5));
      p.rect(x - 1, armY - 1, x + 9, armY - 1, OUTLINE_INDEX);
      p.rect(x + 1, armY + 2, x + 8, armY + 2, OUTLINE_INDEX);
      p.set(x + 9, armY, OUTLINE_INDEX);
      p.set(x + 9, armY + 1, OUTLINE_INDEX);
      lx = x + 7.5;
      ly = armY + 3;
      p.set(Math.round(lx), ly - 1, OUTLINE_INDEX);
    }
    const lw = between(rng, 3, 4);
    const lh = between(rng, 8, 10);
    const top = Math.round(ly);
    // Cap, glowing panes with bars, and a bottom plate.
    p.polygon([[lx, top - 3], [lx + lw + 2, top + 2], [lx - lw - 2, top + 2]], (px) => tone(metal, px < lx ? 0.9 : 0.4));
    p.part({ x0: lx - lw - 1, y0: top + 2, x1: lx + lw + 1, y1: top + lh }, (px, py) => Math.abs(px - lx) <= lw + 0.5 && py >= top + 2 && py <= top + lh, (px, py) => {
      if (Math.abs(px - lx) < 0.6) return tone(metal, 0.5);
      const d = Math.abs(px - lx) / lw + Math.abs(py - (top + 2 + lh / 2)) / (lh / 2);
      return tone(MATERIALS.glow, 1.05 - d * 0.45);
    });
    p.box({ x0: Math.round(lx - lw - 1), y0: top + lh, x1: Math.round(lx + lw + 1), y1: top + lh + 2 }, metal);
    const noun = kind === 'crook' ? 'hanging lantern post' : 'lamp post';
    return { noun, variant: kind, description: `An iron ${noun} with a warm glowing lantern; it lights a street or a square at night.` };
  },
};

/** Layered flames: a dark red outside, orange, then a pale yellow core, with a few licking tongues. */
export function drawFlames(p: Painter, rng: SeededRandom, cx: number, baseY: number, halfWidth: number, height: number): void {
  const tongues = between(rng, 3, 5);
  for (let layer = 0; layer < 3; layer++) {
    const shrink = layer * 0.3;
    const levels = [0.25, 0.6, 0.95];
    for (let t = 0; t < tongues; t++) {
      const off = ((t + 0.5) / tongues - 0.5) * halfWidth * 1.4 * (1 - shrink);
      const h = height * (1 - shrink) * (t === Math.floor(tongues / 2) ? 1 : 0.6 + rng.next() * 0.3);
      const w = Math.max(1, halfWidth * (1 - shrink) * 0.7);
      p.polygon([[cx + off, baseY - h], [cx + off + w, baseY], [cx + off - w, baseY]], () => tone(MATERIALS.fire, levels[layer] ?? 0.5), { outline: layer === 0, outlineColour: 41 });
    }
  }
}

// ---- Crates and barrels ------------------------------------------------------------------------

export const CRATES: Archetype = {
  id: 'crates',
  name: 'Crates and barrels',
  keywords: ['crate', 'crates', 'barrel', 'barrels', 'cask', 'casks', 'keg', 'kegs', 'stack', 'pile', 'sacks', 'sack', 'supplies', 'stockpile'],
  related: ['chest', 'box', 'boxes', 'storage', 'cargo', 'goods', 'warehouse', 'wine', 'ale', 'beer', 'brewery', 'loot', 'treasure', 'harbour', 'dock'],
  rank: 4,
  footprints: [{ w: 1, h: 1 }, { w: 2, h: 1 }, { w: 2, h: 2 }],
  defaultFootprint: { w: 2, h: 1 },
  canvasSize: () => 'standard',
  category: 'decoration',
  blocksMovement: () => true,
  build: () => ({ instant: true }),
  tags: ['storage'],
  draw(p, ctx) {
    const { rng, width, ground, style } = ctx;
    const w = style.words;
    const want = w.has('barrel') || w.has('barrels') || w.has('cask') || w.has('casks') || w.has('keg') || w.has('kegs') ? 'barrel' : w.has('crate') || w.has('crates') || w.has('box') || w.has('boxes') ? 'crate' : 'mixed';
    const item = (): 'crate' | 'barrel' | 'sack' => (want !== 'mixed' ? (rng.chance(0.8) ? want : pickOne(rng, ['crate', 'barrel', 'sack'] as const)) : pickOne(rng, ['crate', 'crate', 'barrel', 'barrel', 'sack'] as const));
    const size = width <= 32 ? 11 : between(rng, 12, 14);
    const perRow = Math.max(1, Math.floor((width - 4) / (size + 1)));
    const rows = width <= 32 ? 2 : ctx.footprint.h >= 2 ? 3 : 2;
    let counts = { crate: 0, barrel: 0, sack: 0 };
    let y = ground;
    for (let row = 0; row < rows; row++) {
      const n = Math.max(1, perRow - row);
      const span = n * size + (n - 1);
      const start = Math.round((width - span) / 2) + (row > 0 ? rng.int(-2, 3) : 0);
      const tops: number[] = [];
      for (let i = 0; i < n; i++) {
        if (row > 0 && rng.chance(0.2)) continue;
        const kind = item();
        counts = { ...counts, [kind]: counts[kind] + 1 };
        const x0 = start + i * (size + 1);
        tops.push(drawItem(p, rng, kind, x0, y, size));
      }
      if (tops.length === 0) break;
      y = Math.min(...tops) + 2;
    }
    const parts = (Object.entries(counts) as [string, number][]).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}${n === 1 ? '' : 's'}`);
    const noun = counts.barrel > counts.crate ? 'barrel stack' : counts.crate > 0 ? 'crate stack' : 'pile of sacks';
    return { noun, variant: parts.join(', '), description: `A ${noun} (${parts.join(', ')}) of village supplies, stacked by the road.` };
  },
};

/** Draws one crate, barrel or sack standing on `bottom`; returns its top row. */
function drawItem(p: Painter, rng: SeededRandom, kind: 'crate' | 'barrel' | 'sack', x0: number, bottom: number, size: number): number {
  const wood = rng.chance(0.3) ? MATERIALS.paleWood : MATERIALS.wood;
  if (kind === 'crate') {
    const x1 = x0 + size - 1;
    const top = bottom - size + 1;
    const lid = 3;
    // Top face, then the front with a frame and a diagonal brace.
    p.box({ x0, y0: top - lid, x1, y1: top }, wood, { light: () => 0.95 });
    p.part({ x0, y0: top, x1, y1: bottom }, (x, y) => x >= x0 && x <= x1 && y >= top && y <= bottom, (x, y) => {
      const frame = x <= x0 + 2 || x >= x1 - 2 || y <= top + 2 || y >= bottom - 2;
      const u = (x - x0) / (size - 1);
      if (frame) return tone(wood, 0.85 - u * 0.45);
      const brace = Math.abs((x - x0) - (bottom - y)) <= 1;
      if (brace) return tone(wood, 0.7 - u * 0.3);
      return tone(wood, (y - top) % 3 === 0 ? 0.1 : 0.45 - u * 0.25);
    });
    p.paint(x0 + 1, top + 1, tone(MATERIALS.steel, 1));
    p.paint(x1 - 1, top + 1, tone(MATERIALS.steel, 0.7));
    return top - lid;
  }
  if (kind === 'barrel') {
    const bw = size - 1;
    const bh = size + 1;
    const x1 = x0 + bw - 1;
    const top = bottom - bh + 1;
    const cx = (x0 + x1) / 2;
    p.part({ x0, y0: top, x1, y1: bottom }, (x, y) => {
      if (x < x0 || x > x1 || y < top || y > bottom) return false;
      const corner = (x === x0 || x === x1) && (y === top || y === bottom);
      return !corner;
    }, (x, y) => {
      const u = (x - x0) / Math.max(1, bw - 1);
      const hoop = y === top + 2 || y === bottom - 2 || y === top + 3 || y === bottom - 3;
      if (hoop) return tone(MATERIALS.iron, cylinderLight(u) * 0.9 + 0.1);
      const stave = (x - x0) % 3 === 2;
      return tone(wood, cylinderLight(u) - (stave ? 0.25 : 0));
    });
    // Lid: an ellipse showing the top.
    p.ellipse(cx, top, bw / 2 - 0.5, 1.5, (nx) => tone(wood, 0.55 - nx * 0.2));
    return top - 2;
  }
  // A sack: a flat-bottomed body, pinched at a tied neck with the cloth flaring above the knot.
  const sack = rng.chance(0.5) ? MATERIALS.canvas : MATERIALS.sandstone;
  const sx = x0 + size / 2 - 0.5;
  const top = bottom - size;
  const bodyTop = top + 3;
  const ry = (bottom - bodyTop) / 2;
  const cyb = bodyTop + ry;
  const rx = size / 2 - 0.5;
  const inside = (x: number, y: number): boolean => {
    const u = Math.abs(x - sx);
    if (y < top || y > bottom) return false;
    if (y === top) return u <= 2;
    if (y < bodyTop) return u <= 1;
    const dy = y < cyb ? (y - cyb) / ry : 0;
    return u <= rx * Math.sqrt(Math.max(0, 1 - dy * dy)) + 0.3;
  };
  p.part({ x0, y0: top, x1: x0 + size, y1: bottom }, inside, (x, y) => (y === bodyTop - 1 ? tone(MATERIALS.soil, 0.2) : tone(sack, sphereLight((x - sx) / rx, (y - cyb) / (ry + 1)))));
  return top;
}

// ---- Market cart -------------------------------------------------------------------------------

type Cargo = 'apples' | 'oranges' | 'cabbages' | 'melons' | 'fish' | 'flowers' | 'bread' | 'crates';
const CARGO_WORDS: Readonly<Record<string, Cargo>> = {
  apple: 'apples', apples: 'apples', fruit: 'apples', orange: 'oranges', oranges: 'oranges', pumpkin: 'oranges', pumpkins: 'oranges',
  cabbage: 'cabbages', cabbages: 'cabbages', vegetables: 'cabbages', veg: 'cabbages', lettuce: 'cabbages', melon: 'melons', melons: 'melons',
  fish: 'fish', fishmonger: 'fish', flower: 'flowers', flowers: 'flowers', florist: 'flowers', bread: 'bread', bakery: 'bread', loaves: 'bread', baker: 'bread',
  crates: 'crates', goods: 'crates',
};

export const CART: Archetype = {
  id: 'cart',
  name: 'Market cart',
  keywords: ['cart', 'wagon', 'barrow', 'wheelbarrow', 'handcart', 'stall', 'cartwheel'],
  related: ['market', 'shop', 'vendor', 'merchant', 'trader', 'fruit', 'vegetables', 'fishmonger', 'florist', 'bakery', 'food', 'stand'],
  rank: 5,
  footprints: [{ w: 2, h: 1 }, { w: 2, h: 2 }],
  defaultFootprint: { w: 2, h: 1 },
  canvasSize: () => 'standard',
  category: 'decoration',
  blocksMovement: () => true,
  build: () => ({ instant: true }),
  tags: ['market'],
  draw(p, ctx) {
    const { rng, width, height, ground, style } = ctx;
    let cargo: Cargo | undefined;
    for (const w of style.words) cargo ??= CARGO_WORDS[w];
    cargo ??= pickOne(rng, ['apples', 'oranges', 'cabbages', 'melons', 'fish', 'flowers', 'bread', 'crates'] as const);
    const canopy = ctx.footprint.h >= 2 || style.words.has('stall') || style.words.has('canopy') || style.words.has('awning');
    const wood = style.material === 'paleWood' || rng.chance(0.3) ? MATERIALS.paleWood : MATERIALS.wood;
    const bodyX0 = 5;
    const bodyX1 = between(rng, 44, 50);
    const wheelR = between(rng, 7, 9);
    const wheelCY = ground - wheelR;
    const bodyBottom = wheelCY + 1;
    const bodyTop = bodyBottom - between(rng, 11, 14);

    // Handles out to the right, with a prop leg.
    p.box({ x0: bodyX1 - 2, y0: bodyBottom - 6, x1: Math.min(width - 3, bodyX1 + 13), y1: bodyBottom - 4 }, wood, { light: () => 0.7 });
    p.box({ x0: Math.min(width - 6, bodyX1 + 9), y0: bodyBottom - 4, x1: Math.min(width - 4, bodyX1 + 11), y1: ground }, wood, { light: () => 0.4 });

    // Canopy posts behind the load.
    let awningY = 0;
    if (canopy) {
      awningY = Math.max(4, bodyTop - between(rng, 26, Math.min(36, height - 40)));
      for (const px of [bodyX0 + 2, bodyX1 - 4]) p.box({ x0: px, y0: awningY, x1: px + 2, y1: bodyTop }, wood, { light: (u) => 0.9 - u * 0.6 });
    }

    // The load, heaped above the body.
    drawCargo(p, rng, cargo, bodyX0 + 2, bodyX1 - 2, bodyTop);

    // Body: three boards, lit left, with a top rail and corner posts.
    p.part({ x0: bodyX0, y0: bodyTop, x1: bodyX1, y1: bodyBottom }, (x, y) => x >= bodyX0 && x <= bodyX1 && y >= bodyTop && y <= bodyBottom, (x, y) => {
      const u = (x - bodyX0) / (bodyX1 - bodyX0);
      const level = u < 0.35 ? 0.95 : u < 0.75 ? 0.7 : 0.45;
      if (y === bodyTop + 1) return tone(wood, level + 0.1);
      if ((y - bodyTop) % 4 === 0) return tone(wood, level - 0.45);
      if (x === bodyX0 + 3 || x === bodyX1 - 3) return tone(wood, level - 0.3);
      return tone(wood, level);
    });

    // A big spoked wheel in front (the far one is hidden by the body, as in the kit's cart).
    drawWheel(p, bodyX0 + wheelR + 3, wheelCY, wheelR, rng.chance(0.5) ? 6 : 8);

    if (canopy) {
      const design = designCloth(rng, style.words, style.cloths, false);
      const a = CLOTHS[design.cloths[0] ?? 'red'];
      const b = CLOTHS[design.cloths[1] ?? 'white'];
      const ax0 = bodyX0 - 2;
      const ax1 = bodyX1 + 2;
      const ah = 8;
      p.part({ x0: ax0, y0: awningY - ah, x1: ax1, y1: awningY + 3 }, (x, y) => {
        if (x < ax0 || x > ax1) return false;
        const slope = Math.round(((x - ax0) / (ax1 - ax0)) * 0);
        if (y < awningY - ah + slope) return false;
        if (y <= awningY) return true;
        // Scalloped edge.
        const local = (x - ax0) % 5;
        return y <= awningY + (local === 0 || local === 4 ? 1 : 3);
      }, (x, y) => {
        const stripe = Math.floor((x - ax0) / 5) % 2 === 0 ? a : b;
        const v = (y - (awningY - ah)) / (ah + 3);
        return tone(stripe, 1 - v * 0.55 - ((x - ax0) / (ax1 - ax0)) * 0.25);
      });
    }
    const noun = canopy ? `market stall cart with ${cargo}` : `market cart of ${cargo}`;
    return { noun, variant: `${cargo}${canopy ? ', awning' : ''}`, description: `A wooden ${noun}; it makes a square feel like a market.` };
  },
};

function drawWheel(p: Painter, cx: number, cy: number, r: number, spokes: number): void {
  const wood = MATERIALS.wood;
  p.ellipse(cx, cy, r, r, (nx, ny) => {
    const d = Math.hypot(nx, ny);
    if (d > 0.72) return tone(wood, 0.75 - nx * 0.3 - ny * 0.3);
    return 0;
  });
  // Clear the inside, then spokes and hub.
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) if (Math.hypot(x, y) < r * 0.62) p.set(cx + x, cy + y, 0);
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2 + 0.2;
    p.line(cx, cy, cx + Math.cos(a) * (r - 1), cy + Math.sin(a) * (r - 1), tone(wood, 0.3));
  }
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      const d = Math.hypot(x, y);
      if (d >= r * 0.62 - 0.5 && d < r * 0.62 + 0.5 && p.get(cx + x, cy + y) === 0) p.set(cx + x, cy + y, OUTLINE_INDEX);
    }
  }
  p.blob(cx, cy, 1.5, 1.5, MATERIALS.iron, { outline: false });
  p.set(cx, cy, tone(MATERIALS.iron, 0.2));
}

function drawCargo(p: Painter, rng: SeededRandom, cargo: Cargo, x0: number, x1: number, top: number): void {
  const fruit: Partial<Record<Cargo, Material>> = { apples: CLOTHS.red, oranges: CLOTHS.orange, cabbages: MATERIALS.grass, melons: MATERIALS.grass };
  const m = fruit[cargo];
  if (m !== undefined) {
    const r = cargo === 'melons' ? 3.5 : 2.5;
    const step = r * 2 - 0.5;
    for (let layer = 0; layer < 3; layer++) {
      const y = top - r + 1 - layer * (r * 1.3);
      const inset = layer * (r + 2);
      for (let x = x0 + r + inset + (layer % 2) * r * 0.5; x <= x1 - r - inset; x += step) {
        p.blob(x + rng.int(-1, 1), y, r, r, m, { outlineColour: tone(m, 0) });
        if (cargo === 'apples' || cargo === 'oranges') p.set(Math.round(x), Math.round(y - r), tone(MATERIALS.grass, 0.7));
        if (cargo === 'melons') for (let k = -1; k <= 1; k++) p.paint(Math.round(x) + k * 2, Math.round(y), tone(MATERIALS.grass, 0.95));
      }
    }
    return;
  }
  if (cargo === 'fish') {
    for (let i = 0; i < 6; i++) {
      const x = x0 + 3 + i * ((x1 - x0 - 6) / 5);
      const y = top - 2 - (i % 2) * 2;
      p.ellipse(x, y, 4, 1.5, (nx) => tone(MATERIALS.spray, 0.9 - nx * 0.4));
      p.polygon([[x + 4, y], [x + 7, y - 2], [x + 7, y + 2]], () => tone(MATERIALS.water, 0.6));
      p.paint(Math.round(x - 2), Math.round(y), OUTLINE_INDEX);
    }
    return;
  }
  if (cargo === 'flowers') {
    const blooms = [CLOTHS.red, CLOTHS.yellow, CLOTHS.white, CLOTHS.pink, CLOTHS.sky];
    for (let x = x0 + 2; x <= x1 - 2; x += 3) {
      const h = between(rng, 3, 8);
      p.line(x, top, x, top - h, tone(MATERIALS.grass, 0.4));
      const c = pickOne(rng, blooms);
      p.blob(x, top - h - 1, 1.5, 1.5, c, { outline: false });
      p.set(x, top - h - 1, tone(MATERIALS.glow, 0.8));
    }
    return;
  }
  if (cargo === 'bread') {
    for (let layer = 0; layer < 2; layer++) {
      for (let x = x0 + 4 + layer * 4; x <= x1 - 4 - layer * 4; x += 7) {
        const y = top - 2 - layer * 3;
        p.ellipse(x, y, 3.5, 2, (nx, ny) => tone(MATERIALS.gold, 0.6 - nx * 0.3 - ny * 0.3));
        p.paint(x - 1, y - 1, tone(MATERIALS.glow, 0.7));
        p.paint(x + 1, y - 1, tone(MATERIALS.glow, 0.7));
      }
    }
    return;
  }
  for (let x = x0 + 1; x + 9 <= x1; x += 11) p.box({ x0: x, y0: top - 9, x1: x + 9, y1: top }, MATERIALS.paleWood);
}

