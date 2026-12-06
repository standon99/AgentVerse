// Buildings: towers, castle keeps and tents.

import type { BuildSpec } from '../../piece/piece.js';
import { between, listWords, pickOne, type Archetype, type DrawContext, type Drawn } from './archetype.js';
import { CLOTHS, FESTIVE_CLOTHS, MATERIALS, type ClothName, type MaterialName } from './materials.js';
import { cylinderLight, tone, type Material, type Painter } from './painter.js';
import { designCloth, drawBattlements, drawCloth, drawConeRoof, drawDoor, drawTopFlag, drawWall, drawWindow, windowRows, type WallStyle, type WindowKind } from './parts.js';

const MASONRY: readonly MaterialName[] = ['stone', 'stone', 'stone', 'sandstone', 'brick', 'darkStone', 'marble'];

function wallMaterial(ctx: DrawContext, fallback: readonly MaterialName[] = MASONRY): { name: MaterialName; material: Material } {
  const name = ctx.style.material ?? pickOne(ctx.rng, fallback);
  return { name, material: MATERIALS[name] };
}

function materialWord(name: MaterialName): string {
  const words: Partial<Record<MaterialName, string>> = { darkStone: 'dark stone', paleWood: 'pale wood', darkWood: 'dark wood' };
  return words[name] ?? name;
}

function wallStyle(ctx: DrawContext, name: MaterialName, material: Material): WallStyle {
  if (name === 'wood' || name === 'darkWood' || name === 'paleWood') return { material, course: 5, block: 4, planks: true };
  if (name === 'brick') return { material, course: 3, block: 6 };
  return { material, course: pickOne(ctx.rng, [4, 5]), block: pickOne(ctx.rng, [7, 8, 9]) };
}

// ---- Tower -------------------------------------------------------------------------------------

function drawTowerAt(p: Painter, ctx: DrawContext, cx: number, bodyW: number, bodyTop: number, bottom: number, opts: { name: MaterialName; material: Material; top: 'battlements' | 'roof'; roof: Material; roofH?: number; windows: WindowKind; flag: readonly ClothName[] | null; seed: number; door: boolean; plinth: boolean; round?: boolean; ivy?: boolean; banner?: readonly ClothName[] }): { topY: number } {
  const { rng } = ctx;
  const x0 = Math.round(cx - bodyW / 2);
  const x1 = x0 + bodyW - 1;
  const style = { ...wallStyle(ctx, opts.name, opts.material), ...(opts.round === true ? { round: true } : {}) };
  const plinthH = opts.plinth ? between(rng, 4, 6) : 0;
  drawWall(p, x0, bodyTop, x1, bottom - plinthH, style, opts.seed, { openBottom: opts.plinth });
  if (opts.plinth) p.box({ x0: x0 - 2, y0: bottom - plinthH, x1: x1 + 2, y1: bottom }, opts.material, { light: (u, v) => 0.8 - u * 0.6 - v * 0.15 });

  // Windows, floor by floor.
  const spacing = between(rng, 17, 24);
  const columns = bodyW >= 34 ? pickOne(rng, [2, 3]) : bodyW >= 24 ? pickOne(rng, [1, 2]) : 1;
  const stagger = columns > 1 && rng.chance(0.4);
  const rows = windowRows(rng, bodyTop + 6, bottom - plinthH - (opts.door ? 20 : 6), spacing);
  rows.forEach((y, floor) => {
    for (let c = 0; c < columns; c++) {
      if (stagger && (c + floor) % 2 === 1) continue;
      const wx = Math.round(x0 + ((c + 1) * bodyW) / (columns + 1)) - (opts.windows === 'slit' ? 1 : 0);
      drawWindow(p, opts.windows, wx, y, opts.material, opts.name === 'wood' && floor === 0);
    }
  });
  if (opts.ivy === true) drawIvy(p, ctx, x0, x1, bodyTop + 8, bottom - plinthH);
  if (opts.door) drawDoor(p, Math.round(cx), bottom - 1, bodyW >= 30 ? between(rng, 9, 11) : between(rng, 6, 7), bodyW >= 30 ? between(rng, 14, 17) : between(rng, 11, 13));

  let topY: number;
  let flagX = Math.round(cx) - 1;
  if (opts.top === 'roof') {
    const roofH = opts.roofH ?? Math.round(bodyW * (0.8 + rng.next() * 0.5));
    topY = drawConeRoof(p, x0 - 2, x1 + 2, bodyTop, roofH, opts.roof);
  } else {
    topY = drawBattlements(p, x0, x1, bodyTop + 2, opts.material, { merlon: bodyW >= 30 ? 5 : 4, gap: 3, height: between(rng, 4, 6) });
    flagX = Math.round(cx) - 1;
    if (opts.banner !== undefined) {
      const bw = bodyW >= 30 ? 9 : 7;
      const design = designCloth(rng, ctx.style.words, opts.banner, false);
      drawCloth(p, rng, Math.round(cx - bw / 2), bodyTop + 4, bw, Math.round(bw * 2.2), { ...design, emblem: bw >= 9 ? design.emblem : 'none' }, { wave: false, hanging: true });
    }
  }
  if (opts.flag !== null) {
    const poleH = Math.min(between(rng, 12, 18), topY - 4);
    if (poleH >= 8) {
      drawTopFlag(p, rng, flagX, topY + (opts.top === 'roof' ? 1 : 0), poleH, opts.flag, ctx.style.words);
      topY -= poleH;
    }
  }
  return { topY };
}

export const TOWER: Archetype = {
  id: 'tower',
  name: 'Tower',
  keywords: ['tower', 'watchtower', 'turret', 'spire', 'belfry', 'lighthouse', 'minaret', 'lookout', 'bastion', 'campanile', 'steeple', 'donjon'],
  related: ['windmill', 'chimney', 'silo', 'pillar', 'column', 'beacon', 'observatory', 'wizard', 'mage', 'tall'],
  rank: 8,
  footprints: [{ w: 1, h: 1 }, { w: 1, h: 2 }, { w: 2, h: 1 }, { w: 2, h: 2 }],
  defaultFootprint: { w: 2, h: 2 },
  canvasSize: () => 'tall',
  category: 'housing',
  blocksMovement: () => true,
  build: (f, style): BuildSpec => (style.material === 'wood' ? { instant: false, cost: { wood: 4 + 2 * f.w * f.h }, workSeconds: 40 + 20 * f.w * f.h } : { instant: false, cost: { stone: 4 + 2 * f.w * f.h }, workSeconds: 50 + 25 * f.w * f.h }),
  tags: ['tower', 'landmark', 'shelter'],
  draw(p, ctx) {
    const { rng, width, height, ground, style } = ctx;
    const { name, material } = wallMaterial(ctx);
    const bodyW = width <= 32 ? between(rng, 16, 22) : ctx.footprint.h === 1 ? between(rng, 28, 38) : between(rng, 32, 46);
    const top = name === 'wood' || rng.chance(0.35) ? 'roof' : 'battlements';
    const roofName = pickOne(rng, ['roofRed', 'slate', 'roofRed'] as const);
    const roofH = Math.min(Math.round(bodyW * (0.8 + rng.next() * 0.5)), Math.round(height * 0.3));
    const room = top === 'roof' ? roofH + 6 : 22;
    const minBody = Math.round(height * 0.42);
    const maxBody = Math.max(minBody, Math.round(height - room - (style.flag !== undefined ? 14 : 4)));
    const bodyH = between(rng, minBody, maxBody);
    const windows: WindowKind = name === 'wood' ? 'square' : pickOne(rng, ['slit', 'slit', 'arched', 'square', 'round']);
    const flag: readonly ClothName[] | null = style.flag !== undefined ? style.flag.cloths : rng.chance(0.5) ? [pickOne(rng, FESTIVE_CLOTHS)] : null;
    const round = name !== 'wood' && rng.chance(0.35);
    const ivy = name !== 'wood' && rng.chance(0.3);
    const banner = top === 'battlements' && rng.chance(0.35) ? (style.cloths.length > 0 ? style.cloths : [pickOne(rng, FESTIVE_CLOTHS)]) : undefined;
    drawTowerAt(p, ctx, width / 2, bodyW, ground - bodyH, ground, { name, material, top, roof: MATERIALS[roofName], roofH, windows, flag, seed: rng.int(0, 1000), door: true, plinth: name !== 'wood', round, ivy, ...(banner !== undefined ? { banner } : {}) });
    const bits = [top === 'roof' ? `a ${roofName === 'slate' ? 'slate' : 'red'} conical roof` : 'battlements', `${windows === 'slit' ? 'arrow-slit' : windows} windows`];
    if (flag !== null) bits.push(`a ${flag[0] ?? 'red'} flag`);
    if (banner !== undefined) bits.push(`a ${banner[0] ?? 'red'} banner`);
    if (ivy) bits.push('ivy');
    const noun = `${round ? 'round ' : ''}${materialWord(name)} ${name === 'wood' ? 'watchtower' : 'tower'}`;
    return { noun, variant: bits.join(', '), description: `A tall ${noun} with ${listWords(bits)}; a landmark villagers can shelter in.` };
  },
};

/** Ivy climbing from the foot of a wall: a few random walks of leaves, painted only onto the wall. */
function drawIvy(p: Painter, ctx: DrawContext, x0: number, x1: number, top: number, bottom: number): void {
  const { rng } = ctx;
  const leaves = MATERIALS.foliage;
  const vines = between(rng, 1, 3);
  for (let v = 0; v < vines; v++) {
    let x = between(rng, x0 + 2, x1 - 2);
    let y = bottom - 1;
    const height = between(rng, Math.round((bottom - top) * 0.3), Math.round((bottom - top) * 0.75));
    for (let k = 0; k < height; k++) {
      const lit = x < (x0 + x1) / 2;
      p.paint(x, y, tone(leaves, lit ? 0.75 : 0.45));
      if (rng.chance(0.55)) p.paint(x + (rng.chance(0.5) ? 1 : -1), y, tone(leaves, lit ? 0.95 : 0.6));
      if (rng.chance(0.25)) p.paint(x, y + 1, tone(leaves, 0.25));
      y -= 1;
      x += rng.int(-1, 2);
      x = Math.max(x0 + 1, Math.min(x1 - 1, x));
    }
  }
}

// ---- Keep --------------------------------------------------------------------------------------

export const KEEP: Archetype = {
  id: 'keep',
  name: 'Castle keep',
  keywords: ['castle', 'keep', 'fort', 'fortress', 'citadel', 'stronghold', 'palace', 'gatehouse', 'chateau', 'kremlin'],
  related: ['manor', 'mansion', 'cathedral', 'temple', 'hall', 'barracks', 'gate', 'king', 'queen', 'royal', 'kingdom', 'wall', 'walls'],
  rank: 10,
  footprints: [{ w: 3, h: 3 }, { w: 4, h: 4 }],
  defaultFootprint: { w: 3, h: 3 },
  canvasSize: () => 'tall',
  category: 'housing',
  blocksMovement: () => true,
  build: (f) => ({ instant: false, cost: { stone: 10 + 4 * f.w, wood: 4 + f.w }, workSeconds: 120 + 40 * f.w }),
  tags: ['castle', 'landmark', 'shelter'],
  draw(p, ctx) {
    const { rng, width, height, ground, style } = ctx;
    const { name, material } = wallMaterial(ctx, ['stone', 'stone', 'sandstone', 'darkStone', 'marble']);
    const roofName = pickOne(rng, ['roofRed', 'slate'] as const);
    const roof = MATERIALS[roofName];
    const roofs = rng.chance(0.5);
    const banners = style.flag?.cloths ?? (style.cloths.length > 0 ? style.cloths : [pickOne(rng, FESTIVE_CLOTHS)]);
    const seed = rng.int(0, 1000);
    const cx = width / 2;
    const wallH = Math.round(height * (0.27 + rng.next() * 0.07));
    const wallTop = ground - wallH;
    const turretW = Math.round(width * (0.22 + rng.next() * 0.05));
    const turretH = wallH + between(rng, 18, 30);
    const inset = 3;

    // The donjon stands behind, taller than everything.
    const donjonW = Math.round(width * (0.36 + rng.next() * 0.08));
    const donjonTop = Math.max(roofs ? donjonW + 18 : 24, ground - turretH - between(rng, 18, 34));
    drawTowerAt(p, ctx, cx, donjonW, donjonTop, wallTop - 4, { name, material, top: roofs ? 'roof' : 'battlements', roof, windows: pickOne(rng, ['arched', 'square', 'round']), flag: banners, seed: seed + 1, door: false, plinth: false });

    // Curtain wall between the turrets, with its own battlements.
    const style2 = wallStyle(ctx, name, material);
    drawWall(p, inset + turretW - 3, wallTop, width - 1 - inset - turretW + 3, ground, style2, seed);
    drawBattlements(p, inset + turretW - 2, width - 1 - inset - turretW + 2, wallTop + 2, material, { merlon: 5, gap: 3, height: 4 });

    // Corner turrets.
    for (const side of [0, 1]) {
      const tcx = side === 0 ? inset + turretW / 2 : width - 1 - inset - turretW / 2;
      drawTowerAt(p, ctx, tcx, turretW, ground - turretH, ground, { name, material, top: roofs ? 'roof' : 'battlements', roof, windows: pickOne(rng, ['slit', 'arched']), flag: null, seed: seed + 2 + side, door: false, plinth: true });
    }

    // The gate: a dark arch with a portcullis or a pair of doors.
    const gateW = Math.round(width * (0.16 + rng.next() * 0.05)) | 1;
    const gateH = Math.min(wallH - 8, Math.round(gateW * 1.3));
    const portcullis = rng.chance(0.5);
    const gx0 = Math.round(cx - gateW / 2);
    const gx1 = gx0 + gateW - 1;
    const gTop = ground - gateH;
    const r = Math.floor(gateW / 2);
    const inGate = (x: number, y: number): boolean => {
      if (x < gx0 || x > gx1 || y > ground || y < gTop) return false;
      if (y >= gTop + r) return true;
      const dx = x - (gx0 + gx1) / 2;
      const dy = gTop + r - y;
      return dx * dx + dy * dy <= (r + 0.5) * (r + 0.5);
    };
    // Voussoirs: a lit stone arch around the opening.
    p.part({ x0: gx0 - 2, y0: gTop - 2, x1: gx1 + 2, y1: ground }, (x, y) => {
      if (x < gx0 - 2 || x > gx1 + 2 || y > ground || y < gTop - 2) return false;
      if (y >= gTop + r) return true;
      const dx = x - (gx0 + gx1) / 2;
      const dy = gTop + r - y;
      return dx * dx + dy * dy <= (r + 2.5) * (r + 2.5);
    }, (x) => tone(material, x < cx ? 1 : 0.6), { openBottom: true });
    if (portcullis) {
      p.part({ x0: gx0, y0: gTop, x1: gx1, y1: ground }, inGate, (x, y) => ((x - gx0) % 3 === 1 || (y - gTop) % 4 === 2 ? tone(MATERIALS.iron, 0.75) : 24), { openBottom: true });
    } else {
      drawDoor(p, Math.round(cx), ground, gateW, gateH, MATERIALS.wood);
      for (let y = gTop + r; y <= ground; y++) p.paint(Math.round(cx), y, 1);
    }

    // Banners hanging either side of the gate.
    const design = designCloth(rng, style.words, banners, false);
    const bw = Math.max(7, Math.round(width * 0.075)) | 1;
    const bh = Math.min(wallH - 10, Math.round(bw * 2.4));
    for (const side of [-1, 1]) {
      const bx = Math.round(cx + side * (gateW / 2 + 4 + bw / 2) - bw / 2);
      p.rect(bx - 1, wallTop + 5, bx + bw, wallTop + 5, tone(MATERIALS.darkWood, 0.5));
      drawCloth(p, rng, bx, wallTop + 6, bw, bh, { ...design, shape: 'rect' }, { wave: false, hanging: true });
    }

    const noun = `${materialWord(name)} castle keep`;
    const variant = [roofs ? `${roofName === 'slate' ? 'slate' : 'red'}-roofed towers` : 'battlemented towers', portcullis ? 'a portcullis gate' : 'a great wooden gate', `${banners[0] ?? 'red'} banners`];
    return { noun, variant: variant.join(', '), description: `A ${noun} with ${listWords(variant)}; the heart of a town and a shelter in storms.` };
  },
};

// ---- Tent --------------------------------------------------------------------------------------

export const TENT: Archetype = {
  id: 'tent',
  name: 'Tent',
  keywords: ['tent', 'pavilion', 'yurt', 'marquee', 'teepee', 'tipi', 'canopy', 'camp'],
  related: ['hut', 'house', 'shelter', 'cabin', 'home', 'circus', 'fair', 'festival', 'shack', 'cottage'],
  rank: 6,
  footprints: [{ w: 1, h: 1 }, { w: 2, h: 2 }, { w: 3, h: 3 }],
  defaultFootprint: { w: 2, h: 2 },
  canvasSize: () => 'standard',
  category: 'housing',
  blocksMovement: () => true,
  build: (f) => ({ instant: false, cost: { wood: 1 + f.w * 2 }, workSeconds: 15 + 10 * f.w }),
  tags: ['tent', 'shelter'],
  draw(p, ctx) {
    const { rng, width, height, ground, style } = ctx;
    const cloths = designCloth(rng, style.words, style.cloths, false).cloths;
    const a = CLOTHS[cloths[0] ?? 'red'];
    const b = style.cloths.length === 1 && rng.chance(0.3) ? a : CLOTHS[cloths[1] ?? 'white'];
    const kind = style.words.has('pavilion') || style.words.has('yurt') || style.words.has('marquee') ? 'pavilion' : style.words.has('teepee') || style.words.has('tipi') ? 'ridge' : pickOne(rng, ['pavilion', 'ridge'] as const);
    const cx = (width - 1) / 2;
    const stripes = between(rng, 4, 7) * 2;
    const stripeOf = (x: number, y: number, apexY: number, half: number): number => {
      const span = Math.max(1, ((y - apexY + 1) / Math.max(1, ground - apexY)) * half);
      const u = (x - cx) / span;
      return Math.floor(((u + 1) / 2) * stripes);
    };
    const flagCloths = style.flag?.cloths ?? [cloths[0] ?? 'red'];
    if (kind === 'pavilion') {
      const half = width / 2 - 6;
      const wallH = Math.round(height * (0.2 + rng.next() * 0.08));
      const eave = ground - wallH;
      const roofH = Math.round(half * (0.9 + rng.next() * 0.5));
      const apex = eave - roofH;
      // Wall: vertical stripes, lit left.
      p.part({ x0: cx - half, y0: eave, x1: cx + half, y1: ground }, (x, y) => Math.abs(x - cx) <= half && y >= eave && y <= ground, (x) => {
        const u = (x - (cx - half)) / (2 * half);
        const m = Math.floor(u * stripes) % 2 === 0 ? a : b;
        return tone(m, cylinderLight(u));
      });
      // Door: a dark opening with tied-back flaps.
      const dw = Math.max(3, Math.round(half * 0.35));
      for (let y = eave + 3; y <= ground - 1; y++) {
        const open = Math.round(((y - eave - 3) / Math.max(1, ground - eave - 3)) * dw);
        for (let x = Math.round(cx) - open; x <= Math.round(cx) + open; x++) p.paint(x, y, x < cx ? 40 : 24);
        p.paint(Math.round(cx) - open - 1, y, tone(a, 0.2));
        p.paint(Math.round(cx) + open + 1, y, tone(a, 0.2));
      }
      // Roof: a cone of radiating stripes, then a scalloped valance.
      p.polygon([[cx, apex], [cx + half + 3, eave + 1], [cx - half - 3, eave + 1]], (x, y) => {
        const s = stripeOf(x, y, apex, half + 3);
        const m = s % 2 === 0 ? a : b;
        const u = Math.max(0, Math.min(1, (x - (cx - half - 3)) / (2 * half + 6)));
        return tone(m, cylinderLight(u) + 0.05);
      });
      const scallop = 4;
      for (let x = Math.round(cx - half - 2); x <= cx + half + 2; x++) {
        const k = Math.floor((x - (cx - half - 2)) / scallop);
        const local = (x - (cx - half - 2)) % scallop;
        const depth = local === 0 || local === scallop - 1 ? 1 : 2;
        const m = k % 2 === 0 ? b : a;
        for (let d = 1; d <= depth; d++) p.set(x, eave + d, tone(m, 0.7));
        p.set(x, eave + depth + 1, 1);
      }
      drawTopFlag(p, rng, Math.round(cx) - 1, apex + 1, Math.min(14, Math.max(8, apex - 3)), flagCloths, style.words);
    } else {
      const half = width / 2 - 4;
      const apex = Math.max(10, ground - Math.round(half * (1.5 + rng.next() * 0.5)));
      p.polygon([[cx, apex], [cx + half + 0.5, ground + 1], [cx - half - 0.5, ground + 1]], (x, y) => {
        const s = stripeOf(x, y, apex, half);
        const m = s % 2 === 0 ? a : b;
        return tone(m, x < cx ? 0.95 : 0.45);
      }, { openBottom: false });
      // Door flaps: a dark triangle, its edges tied back.
      const dh = Math.round((ground - apex) * 0.55);
      for (let y = ground - dh; y <= ground - 1; y++) {
        const open = Math.round(((y - (ground - dh)) / dh) * half * 0.45);
        for (let x = Math.round(cx) - open; x <= Math.round(cx) + open; x++) p.paint(x, y, x < cx ? 40 : 24);
        p.paint(Math.round(cx) - open - 1, y, tone(a, 0.25));
      }
      // Pole tips through the apex.
      p.set(Math.round(cx) - 1, apex - 1, tone(MATERIALS.wood, 0.4));
      p.set(Math.round(cx) + 1, apex - 1, tone(MATERIALS.wood, 0.6));
      p.set(Math.round(cx) - 2, apex - 2, 1);
      p.set(Math.round(cx) + 2, apex - 2, 1);
      if (style.flag !== undefined || rng.chance(0.5)) drawTopFlag(p, rng, Math.round(cx) - 1, apex, Math.min(12, Math.max(8, apex - 3)), flagCloths, style.words);
      // Guy ropes to pegs.
      for (const side of [-1, 1]) {
        const px = Math.round(cx + side * (half + 2));
        if (px > 1 && px < width - 2) {
          p.line(cx + side * half * 0.4, apex + (ground - apex) * 0.4, px, ground - 1, tone(MATERIALS.soil, 0.9));
          p.set(px, ground, tone(MATERIALS.wood, 0.3));
        }
      }
    }
    const colourText = cloths[0] === cloths[1] || a === b ? `${cloths[0] ?? 'red'}` : `${cloths[0] ?? 'red'} and ${cloths[1] ?? 'white'} striped`;
    const noun = kind === 'pavilion' ? 'pavilion tent' : 'tent';
    return { noun: `${colourText} ${noun}`, variant: `${kind}, ${colourText}`, description: `A ${colourText} ${noun}: a festive place to rest, and a shelter from rain.` };
  },
};

