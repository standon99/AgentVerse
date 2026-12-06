// Trees and bushes, fountains, statues and obelisks.

import type { SeededRandom } from '@agent-village/sim';
import { OUTLINE_INDEX } from '../../kit/palette.js';
import { between, pickOne, type Archetype } from './archetype.js';
import { CLOTHS, MATERIALS, type MaterialName } from './materials.js';
import { cylinderLight, ellipseInside, sphereLight, tone, type Material, type Painter } from './painter.js';
import { drawFlames } from './props.js';

// ---- Tree and bush -----------------------------------------------------------------------------

type Leaves = 'summer' | 'autumn' | 'blossom' | 'fruit' | 'snow';

const AUTUMN: Material = [40, 41, 20, 42, 23, 34];
const DARK_FOLIAGE: Material = [8, 3, 9, 5, 6];

export const TREE: Archetype = {
  id: 'tree',
  name: 'Tree or bush',
  keywords: ['tree', 'oak', 'pine', 'fir', 'spruce', 'birch', 'willow', 'bush', 'shrub', 'hedge', 'sapling', 'cherry', 'maple', 'elm', 'conifer', 'evergreen'],
  related: ['plant', 'garden', 'forest', 'wood', 'woods', 'grove', 'orchard', 'flower', 'flowers', 'leaf', 'leaves', 'green', 'nature', 'park', 'topiary', 'blossom'],
  rank: 4,
  footprints: [{ w: 1, h: 1 }, { w: 2, h: 2 }],
  defaultFootprint: { w: 1, h: 1 },
  canvasSize: (_f, style) => (isBush(style.words) ? 'flat' : 'tall'),
  category: 'decoration',
  blocksMovement: () => true,
  build: () => ({ instant: true }),
  // `tree` is reserved for the sim's own (choppable) trees; a custom tree is scenery.
  tags: ['plant'],
  draw(p, ctx) {
    const { rng, width, height, ground, style } = ctx;
    const w = style.words;
    const bush = isBush(w);
    const pineWords = w.has('pine') || w.has('fir') || w.has('spruce') || w.has('conifer') || w.has('evergreen');
    const leafWords: Leaves | undefined = w.has('autumn') || w.has('fall') || w.has('maple') ? 'autumn' : w.has('blossom') || w.has('cherry') || w.has('flowering') ? 'blossom' : w.has('fruit') || w.has('apple') || w.has('orchard') || w.has('berry') || w.has('berries') ? 'fruit' : w.has('snow') || w.has('winter') || w.has('snowy') ? 'snow' : undefined;
    // Pines only when asked, or when nothing about the leaves was asked; they keep their needles in autumn.
    const shape = pineWords ? 'pine' : bush ? 'bush' : leafWords !== undefined && leafWords !== 'snow' ? pickOne(rng, width > 32 ? ['round', 'round', 'round', 'tall'] : ['round']) : pickOne(rng, width > 32 ? ['round', 'round', 'round', 'pine', 'tall'] : ['round', 'round', 'pine']);
    const leaves: Leaves = leafWords ?? (shape === 'pine' ? 'summer' : pickOne(rng, ['summer', 'summer', 'summer', 'autumn', 'blossom', 'fruit']));
    const foliage = leaves === 'autumn' && shape !== 'pine' ? AUTUMN : shape === 'pine' ? DARK_FOLIAGE : MATERIALS.foliage;
    const birch = w.has('birch') || (shape === 'tall' && rng.chance(0.3));
    const big = width > 32;
    const cx = (width - 1) / 2;

    if (shape === 'pine') {
      const trunkH = big ? between(rng, 10, 14) : between(rng, 6, 9);
      const treeTop = Math.max(3, Math.round(height * (0.08 + rng.next() * 0.12)));
      const half = width / 2 - 4;
      drawTrunk(p, cx, ground - trunkH - 4, ground, big ? 4 : 2, false);
      const tiers = big ? between(rng, 4, 6) : between(rng, 3, 5);
      const bottom = ground - trunkH;
      for (let t = 0; t < tiers; t++) {
        const tierTop = treeTop + Math.round(((bottom - treeTop) * t) / (tiers + 0.5));
        const tierBottom = tierTop + Math.round((bottom - treeTop) / (tiers * 0.75));
        const hw = Math.round(half * (0.45 + (0.55 * (t + 1)) / tiers));
        drawPineTier(p, rng, cx, tierTop, Math.min(bottom, tierBottom), hw, foliage, leaves === 'snow');
      }
      return { noun: leaves === 'snow' ? 'snowy pine' : 'pine tree', variant: `${tiers} tiers`, description: `A ${leaves === 'snow' ? 'snow-dusted ' : ''}pine tree, dark and tall; scenery that villagers walk around (it is not for chopping).` };
    }

    // Round, tall and bush shapes: a canopy of overlapping lit blobs on a trunk.
    const crx = bush ? width / 2 - 3 : shape === 'tall' ? width * 0.36 : width / 2 - 2;
    const cry = bush ? Math.round(crx * 0.72) : shape === 'tall' ? Math.round(height * (big ? 0.3 : 0.34)) : Math.round(crx * (big ? 1.0 : 1.35));
    const trunkH = bush ? 0 : big ? between(rng, 22, 30) : between(rng, 16, 22);
    const ccy = bush ? ground - cry + 2 : Math.max(cry + 3, ground - trunkH - cry + 4);
    if (!bush) drawTrunk(p, cx, ccy, ground, big ? between(rng, 5, 7) : between(rng, 2, 3), birch);
    const blobs: Clump[] = [];
    const count = bush ? between(rng, 5, 7) : big ? between(rng, 11, 15) : between(rng, 7, 10);
    const baseR = Math.max(3, Math.min(crx, cry) * (bush ? 0.55 : 0.48));
    blobs.push({ x: cx, y: ccy, r: baseR * 1.3 });
    for (let i = 0; i < count; i++) {
      const a = rng.next() * Math.PI * 2;
      const d = Math.sqrt(rng.next()) * 0.7;
      const r = baseR * (0.65 + rng.next() * 0.45);
      blobs.push({ x: cx + Math.cos(a) * d * (crx - r * 0.6), y: ccy + Math.sin(a) * d * (cry - r * 0.6), r });
    }
    drawCanopy(p, rng, cx, ccy, crx, cry, blobs, foliage);
    const extras: Material | null = leaves === 'blossom' ? CLOTHS.white : leaves === 'fruit' ? CLOTHS.red : null;
    if (extras !== null) {
      const n = bush ? between(rng, 6, 10) : big ? between(rng, 18, 26) : between(rng, 8, 14);
      for (let i = 0; i < n; i++) {
        const x = Math.round(cx + (rng.next() * 2 - 1) * crx * 0.85);
        const y = Math.round(ccy + (rng.next() * 2 - 1) * cry * 0.85);
        if (!foliage.includes(p.get(x, y)) || !foliage.includes(p.get(x + 1, y + 1))) continue;
        p.set(x, y, tone(extras, 0.95));
        p.set(x + 1, y, tone(extras, 0.55));
        if (leaves === 'fruit') p.set(x + 1, y + 1, tone(extras, 0.25));
      }
    }
    if (leaves === 'snow') snowCaps(p, foliage);
    const leafWord = { summer: '', autumn: 'autumn ', blossom: 'blossoming ', fruit: bush ? 'berry ' : 'fruit ', snow: 'snowy ' }[leaves];
    const noun = bush ? `${leafWord}bush` : `${leafWord}${birch ? 'birch' : shape === 'tall' ? 'poplar' : 'oak'} tree`;
    return { noun, variant: `${shape}, ${leaves}`, description: `A ${noun} for the village${bush ? '' : ', planted where it looks best'}; scenery, not for chopping.` };
  },
};

interface Clump {
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

/**
 * A canopy of leaf clumps. Each clump has a scalloped edge; light is half the whole canopy's
 * (upper left bright, lower right dark) and half the clump's own, and where a clump passes behind
 * a nearer one it gets a dark seam, which is what makes the clumps read. The silhouette is
 * outlined in the outline ramp's dark green rather than the brown-black used for wood and stone.
 */
function drawCanopy(p: Painter, rng: SeededRandom, cx: number, cy: number, crx: number, cry: number, clumps: Clump[], foliage: Material): void {
  clumps.sort((a, b) => a.y - b.y);
  const w = p.width;
  const owner = new Int16Array(p.width * p.height).fill(-1);
  clumps.forEach((b, i) => {
    const lobes = between(rng, 5, 8);
    const phase = rng.next() * Math.PI * 2;
    for (let y = Math.floor(b.y - b.r - 2); y <= Math.ceil(b.y + b.r + 2); y++) {
      for (let x = Math.floor(b.x - b.r - 2); x <= Math.ceil(b.x + b.r + 2); x++) {
        if (x < 1 || y < 1 || x >= p.width - 1 || y >= p.height - 1) continue;
        const dx = x - b.x;
        const dy = (y - b.y) / 0.9;
        const rr = b.r * (1 + 0.12 * Math.sin(lobes * Math.atan2(dy, dx) + phase));
        if (dx * dx + dy * dy <= rr * rr) owner[y * w + x] = i;
      }
    }
  });
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= p.width || y >= p.height ? -1 : (owner[y * w + x] ?? -1));
  for (let y = 0; y < p.height; y++) {
    for (let x = 0; x < p.width; x++) {
      const i = at(x, y);
      if (i < 0) continue;
      if (at(x - 1, y) < 0 || at(x + 1, y) < 0 || at(x, y - 1) < 0 || at(x, y + 1) < 0) {
        p.set(x, y, 3);
        continue;
      }
      const b = clumps[i] as Clump;
      const local = sphereLight((x - b.x) / b.r, (y - b.y) / (b.r * 0.9));
      const global = sphereLight((x - cx) / crx, (y - cy) / cry);
      let level = 0.45 * local + 0.6 * global - 0.05;
      if (at(x, y + 1) > i || at(x + 1, y) > i || at(x - 1, y) > i || at(x, y + 2) > i) level -= 0.4;
      // Leaf texture: a sparse sprinkle of darker pixels, more of them in the shade.
      if ((x * 7 + y * 13 + i * 5) % 11 === 0 && level < 0.75) level -= 0.25;
      p.set(x, y, tone(foliage, level));
    }
  }
}

function isBush(words: ReadonlySet<string>): boolean {
  return words.has('bush') || words.has('shrub') || words.has('hedge') || words.has('topiary');
}

function drawTrunk(p: Painter, cx: number, top: number, ground: number, half: number, birch: boolean): void {
  const bark: Material = birch ? [17, 47, 48, 49] : MATERIALS.wood;
  p.part({ x0: cx - half - 2, y0: top, x1: cx + half + 2, y1: ground }, (x, y) => {
    if (y < top || y > ground) return false;
    // Roots flare at the foot.
    const flare = y >= ground - 2 ? 2 - (ground - y) + 1 : 0;
    return Math.abs(x - cx) <= half + flare;
  }, (x, y) => {
    const u = (x - (cx - half)) / Math.max(1, half * 2);
    if (birch && (y * 7 + x * 3) % 9 === 0) return 24;
    return tone(bark, cylinderLight(Math.max(0, Math.min(1, u))) - ((y + x) % 5 === 0 ? 0.25 : 0));
  });
}

function drawPineTier(p: Painter, rng: SeededRandom, cx: number, top: number, bottom: number, hw: number, foliage: Material, snow: boolean): void {
  const jag: number[] = [];
  for (let x = -hw - 1; x <= hw + 1; x++) jag.push(rng.int(0, 3));
  const inside = (x: number, y: number): boolean => {
    if (y < top || y > bottom + 2) return false;
    const t = (y - top) / Math.max(1, bottom - top);
    const half = Math.max(0.5, t * hw);
    if (Math.abs(x - cx) > half) return false;
    const j = jag[Math.round(x - cx) + hw + 1] ?? 0;
    return y <= bottom + (j === 2 ? 1 : j === 1 ? 2 : 0) - (Math.round(x - cx) % 3 === 0 ? 1 : 0);
  };
  p.part({ x0: cx - hw - 1, y0: top, x1: cx + hw + 1, y1: bottom + 3 }, inside, (x, y) => {
    const u = (x - (cx - hw)) / Math.max(1, 2 * hw);
    const v = (y - top) / Math.max(1, bottom - top);
    if (snow && v < 0.35 && u < 0.7) return tone([47, 48, 49], 1 - u);
    return tone(foliage, 0.95 - u * 0.75 - v * 0.15);
  });
}

function snowCaps(p: Painter, foliage: Material): void {
  for (let y = 1; y < p.height; y++) {
    for (let x = 0; x < p.width; x++) {
      const v = p.get(x, y);
      if (foliage.includes(v) && p.get(x, y - 1) === OUTLINE_INDEX && (x + y) % 3 !== 0) p.set(x, y, 49);
    }
  }
}

// ---- Fountain ----------------------------------------------------------------------------------

export const FOUNTAIN: Archetype = {
  id: 'fountain',
  name: 'Fountain',
  keywords: ['fountain', 'birdbath', 'basin', 'spring'],
  related: ['well', 'pond', 'pool', 'water', 'plaza', 'square', 'spa', 'bath', 'wishing', 'centrepiece', 'centerpiece'],
  rank: 6,
  footprints: [{ w: 1, h: 1 }, { w: 2, h: 2 }, { w: 3, h: 3 }],
  defaultFootprint: { w: 2, h: 2 },
  canvasSize: () => 'standard',
  category: 'decoration',
  blocksMovement: () => true,
  build: (f) => ({ instant: false, cost: { stone: 2 + 2 * f.w }, workSeconds: 20 + 15 * f.w }),
  tags: ['fountain', 'landmark'],
  draw(p, ctx) {
    const { rng, width, ground, style } = ctx;
    const materialName: MaterialName = style.material ?? pickOne(rng, ['stone', 'stone', 'marble', 'sandstone']);
    const stone = MATERIALS[materialName];
    const cx = (width - 1) / 2;
    const rx = width / 2 - 2;
    const ry = Math.max(3, Math.round(rx * 0.42));
    const wallH = width <= 32 ? 4 : between(rng, 5, 8);
    const cy = ground - wallH - ry;
    // Basin wall: a cylinder side under the rim ellipse.
    p.part({ x0: cx - rx - 1, y0: cy, x1: cx + rx + 1, y1: ground }, (x, y) => (y >= cy && Math.abs(x - cx) <= rx + 0.3 && ellipseInside(x, y - wallH, cx, cy, rx, ry)) || ellipseInside(x, y, cx, cy, rx, ry), (x, y) => {
      const u = (x - (cx - rx)) / (2 * rx);
      const course = (y - cy) % 4 === 3;
      const joint = (x + (Math.floor((y - cy) / 4) % 2) * 3) % 6 === 0;
      return tone(stone, cylinderLight(u) - (course || joint ? 0.3 : 0));
    });
    // Rim, then the water inside it.
    p.ellipse(cx, cy, rx, ry, (nx, ny) => tone(stone, 0.9 - nx * 0.35 - ny * 0.15));
    const wrx = rx - 3;
    const wry = Math.max(1.5, ry - 2);
    p.ellipse(cx, cy + 0.5, wrx, wry, (nx, ny) => tone(MATERIALS.water, 0.35 + ny * 0.35 - nx * 0.1), { outlineColour: tone(stone, 0) });
    for (let i = 0; i < Math.round(rx / 2); i++) {
      const x = Math.round(cx + (rng.next() * 2 - 1) * wrx * 0.8);
      const y = Math.round(cy + (rng.next() * 2 - 1) * wry * 0.6);
      if (MATERIALS.water.includes(p.get(x, y) as 29)) {
        p.set(x, y, 46);
        p.paint(x + 1, y, tone(MATERIALS.water, 1));
      }
    }
    // Centre column with one or two bowls, and water falling from each.
    const tiers = width <= 32 ? 1 : between(rng, 1, 2);
    const colW = width <= 32 ? 2 : between(rng, 2, 3);
    const colTop = cy - (width <= 32 ? 14 : between(rng, 20, Math.min(34, cy - 12)));
    p.part({ x0: cx - colW - 1, y0: colTop, x1: cx + colW + 1, y1: cy + 1 }, (x, y) => Math.abs(x - cx) <= colW + 0.3 && y >= colTop && y <= cy + 1, (x) => tone(stone, cylinderLight((x - (cx - colW)) / (2 * colW))), { openBottom: true });
    let topY = colTop;
    for (let t = 0; t < tiers; t++) {
      const by = colTop + Math.round(((cy - colTop) * t) / (tiers + 0.6)) + 2;
      const brx = Math.max(4, Math.round(rx * (0.55 - t * 0.2)));
      const bry = Math.max(1.5, brx * 0.35);
      p.ellipse(cx, by, brx, bry + 1, (nx, ny) => (ny < -0.1 ? tone(MATERIALS.water, 0.7) : tone(stone, 0.85 - nx * 0.5)));
      // Falling water: arcs of spray off both lips.
      for (const side of [-1, 1]) {
        let prev = { x: cx + side * (brx + 1), y: by };
        for (let k = 1; k <= 10; k++) {
          const f = k / 10;
          const next = { x: cx + side * (brx + 1 + f * 3), y: by + f * f * (cy - by - 1) };
          p.line(prev.x, prev.y, next.x, next.y, tone(MATERIALS.spray, 1 - f * 0.5));
          if (k % 4 === 2) p.set(Math.round(next.x) + side, Math.round(next.y), tone(MATERIALS.spray, 0.7));
          prev = next;
        }
      }
      topY = Math.min(topY, by - bry - 1);
    }
    // A jet from the top.
    const jetH = between(rng, 4, 8);
    for (let k = 0; k < jetH; k++) p.set(Math.round(cx), colTop - 1 - k, tone(MATERIALS.spray, k % 2 === 0 ? 1 : 0.7));
    p.set(Math.round(cx) - 1, colTop - jetH, tone(MATERIALS.spray, 0.8));
    p.set(Math.round(cx) + 1, colTop - jetH, tone(MATERIALS.spray, 0.8));
    const noun = `${materialName === 'stone' ? '' : `${materialName} `}fountain`;
    return { noun, variant: `${tiers} tier${tiers === 1 ? '' : 's'}`, description: `A ${tiers === 2 ? 'two-tiered ' : ''}${noun} with splashing water; the centrepiece of a square.` };
  },
};

// ---- Statue and obelisk ------------------------------------------------------------------------

type Holding = 'sword' | 'torch' | 'orb' | 'staff' | 'book';

export const STATUE: Archetype = {
  id: 'statue',
  name: 'Statue or obelisk',
  keywords: ['statue', 'obelisk', 'monument', 'sculpture', 'memorial', 'idol', 'effigy', 'figure', 'monolith', 'menhir'],
  related: ['shrine', 'altar', 'totem', 'column', 'pillar', 'hero', 'king', 'queen', 'knight', 'god', 'goddess', 'gravestone', 'tombstone', 'grave', 'tomb', 'trophy', 'landmark', 'stone', 'founder', 'wizard'],
  rank: 5,
  footprints: [{ w: 1, h: 1 }, { w: 2, h: 2 }],
  defaultFootprint: { w: 1, h: 1 },
  // A figure fills a one-tile prop canvas; an obelisk needs the tall one.
  canvasSize: (f, style) => (f.w >= 2 || style.words.has('obelisk') || style.words.has('monolith') || style.words.has('menhir') ? 'tall' : 'standard'),
  category: 'decoration',
  blocksMovement: () => true,
  build: (f) => ({ instant: false, cost: { stone: 3 * f.w * f.h }, workSeconds: 30 + 20 * f.w }),
  tags: ['monument', 'landmark'],
  draw(p, ctx) {
    const { rng, width, height, ground, style } = ctx;
    const w = style.words;
    const kind = w.has('obelisk') || w.has('monolith') || w.has('menhir') ? 'obelisk' : w.has('statue') || w.has('figure') || w.has('sculpture') || w.has('effigy') || w.has('idol') || w.has('hero') || w.has('knight') || w.has('king') || w.has('queen') ? 'figure' : pickOne(rng, ['figure', 'figure', 'obelisk']);
    const materialName: MaterialName = style.material ?? pickOne(rng, kind === 'obelisk' ? ['stone', 'sandstone', 'marble', 'darkStone'] : ['stone', 'marble', 'bronze', 'patina', 'gold']);
    const body = MATERIALS[materialName];
    const plinthStone = materialName === 'marble' || materialName === 'stone' || materialName === 'sandstone' || materialName === 'darkStone' ? body : MATERIALS.stone;
    const cx = (width - 1) / 2;
    const s = width / 32;

    // Pedestal: a wide foot, a block with a lit top, and a cornice.
    const footH = Math.round(3 * s);
    const blockH = Math.round(between(rng, 9, 13) * s);
    const bw = Math.round((kind === 'obelisk' ? 11 : 9) * s);
    p.box({ x0: cx - bw - 3, y0: ground - footH, x1: cx + bw + 3, y1: ground }, plinthStone, { light: (u, v) => (v < 0.34 ? 1 : 0.8 - u * 0.6) });
    const blockTop = ground - footH - blockH;
    p.box({ x0: cx - bw, y0: blockTop, x1: cx + bw, y1: ground - footH }, plinthStone, { light: (u) => 0.85 - u * 0.65, openBottom: true });
    // A plaque.
    p.box({ x0: cx - Math.round(3 * s), y0: blockTop + Math.round(blockH * 0.35), x1: cx + Math.round(3 * s), y1: blockTop + Math.round(blockH * 0.35) + Math.round(3 * s) }, MATERIALS.gold, { light: (u) => 0.9 - u * 0.5 });
    p.box({ x0: cx - bw - 1, y0: blockTop - 2, x1: cx + bw + 1, y1: blockTop }, plinthStone, { light: () => 1 });
    const standY = blockTop - 2;

    if (kind === 'obelisk') {
      const shaftH = Math.round((standY - Math.max(6, height * 0.12)) * (0.8 + rng.next() * 0.2));
      const top = standY - shaftH;
      const baseHalf = Math.round(6 * s);
      const topHalf = Math.round(3.5 * s);
      p.polygon([[cx - baseHalf, standY + 1], [cx - topHalf, top], [cx + topHalf + 1, top], [cx + baseHalf + 1, standY + 1]], (x, y) => {
        const half = topHalf + ((y - top) / shaftH) * (baseHalf - topHalf);
        const u = (x - (cx - half)) / (2 * half + 1);
        return tone(body, u < 0.5 ? 0.95 : 0.5);
      }, { openBottom: true });
      const capped = rng.chance(0.6);
      const capMat = capped ? MATERIALS.gold : body;
      p.polygon([[cx + 0.5, top - Math.round(5 * s)], [cx + topHalf + 1.5, top + 1], [cx - topHalf - 0.5, top + 1]], (x) => tone(capMat, x <= cx ? 1 : 0.55));
      // Carved glyphs down the middle.
      for (let y = top + 5; y < standY - 4; y += 4) {
        const g = rng.int(0, 3);
        p.paint(cx, y, tone(body, 0.1));
        if (g > 0) p.paint(cx - 1, y + 1, tone(body, 0.1));
        if (g > 1) p.paint(cx + 1, y + 1, tone(body, 0.1));
      }
      const noun = `${materialName === 'darkStone' ? 'dark stone' : materialName} obelisk`;
      return { noun, variant: capped ? 'gilded tip' : 'plain tip', description: `A tall ${noun}${capped ? ' with a gilded tip' : ''}, carved with old signs; a monument for the square.` };
    }

    // A figure on the pedestal, scaled to the canvas.
    // The raised hand and what it holds reach about a quarter of the figure above its head; keep it on the canvas.
    const fh = Math.round(Math.min((standY - 4) / 1.25, (width <= 32 ? 40 : 62) * (0.88 + rng.next() * 0.12)));
    const holding: Holding = w.has('sword') || w.has('knight') ? 'sword' : w.has('torch') ? 'torch' : w.has('orb') || w.has('king') || w.has('queen') ? 'orb' : w.has('wizard') || w.has('staff') || w.has('mage') ? 'staff' : w.has('book') || w.has('scholar') ? 'book' : pickOne(rng, ['sword', 'torch', 'orb', 'staff', 'book']);
    drawFigure(p, rng, cx, standY, fh, body, holding, w.has('crown') || w.has('king') || w.has('queen') || rng.chance(0.25));
    const matWord = materialName === 'patina' ? 'green bronze' : materialName;
    const noun = `${matWord} statue`;
    return { noun, variant: `holding a ${holding}`, description: `A ${noun} of a figure holding a ${holding} aloft, on a carved pedestal; a monument for the square.` };
  },
};

function drawFigure(p: Painter, rng: SeededRandom, cx: number, standY: number, fh: number, m: Material, holding: Holding, crown: boolean): void {
  const headR = Math.max(2, Math.round(fh * 0.1));
  const shoulderY = standY - Math.round(fh * 0.72);
  const waistY = standY - Math.round(fh * 0.42);
  const shoulderHalf = Math.max(3, Math.round(fh * 0.17));
  const hemHalf = Math.max(4, Math.round(fh * 0.22));
  const light = (x: number, half: number): number => cylinderLight(Math.max(0, Math.min(1, (x - (cx - half)) / (2 * half + 1))));
  // Robe from the waist down to the hem, with a fold or two.
  p.polygon([[cx - shoulderHalf + 1, waistY], [cx + shoulderHalf, waistY], [cx + hemHalf + 1, standY + 1], [cx - hemHalf, standY + 1]], (x, y) => {
    const half = shoulderHalf + ((y - waistY) / Math.max(1, standY - waistY)) * (hemHalf - shoulderHalf);
    const fold = Math.abs(x - (cx + 1)) < 0.6 && y > waistY + 2;
    return tone(m, light(x, half) - (fold ? 0.3 : 0));
  }, { openBottom: true });
  // Torso and belt.
  p.box({ x0: cx - shoulderHalf, y0: shoulderY, x1: cx + shoulderHalf, y1: waistY + 1 }, m, { light: (u) => cylinderLight(u) });
  for (let x = cx - shoulderHalf + 1; x < cx + shoulderHalf; x++) p.paint(x, waistY, tone(m, 0.15));
  // Head.
  const headY = shoulderY - headR - 1;
  p.blob(cx + 0.5, headY, headR, headR + 0.5, m);
  if (crown) {
    const cy = headY - headR - 1;
    for (let x = Math.round(cx - headR + 1); x <= Math.round(cx + headR); x++) {
      p.set(x, cy, tone(MATERIALS.gold, 0.8));
      p.set(x, cy + 1, tone(MATERIALS.gold, 0.5));
      if ((x - cx) % 2 === 0) p.set(x, cy - 1, tone(MATERIALS.gold, 1));
    }
  }
  // The near arm hangs at the side; the other is raised, holding something.
  p.box({ x0: cx + shoulderHalf - 1, y0: shoulderY + 1, x1: cx + shoulderHalf + 2, y1: waistY + 2 }, m, { light: () => 0.35 });
  const handX = Math.round(cx - shoulderHalf - Math.max(2, fh * 0.08));
  const handY = Math.round(shoulderY - fh * 0.18);
  const armW = Math.max(1, Math.round(fh * 0.04));
  for (let k = -armW; k <= armW; k++) p.line(cx - shoulderHalf + 1 + k, shoulderY + 2, handX + k, handY, tone(m, 0.9));
  for (let k = -armW - 1; k <= armW + 1; k += 2 * armW + 2) p.line(cx - shoulderHalf + 1 + k, shoulderY + 2, handX + k, handY, OUTLINE_INDEX);
  switch (holding) {
    case 'sword': {
      const tip = Math.max(3, handY - Math.round(fh * 0.3));
      p.part({ x0: handX - 1, y0: tip, x1: handX + 1, y1: handY }, (x, y) => x >= handX - 1 && x <= handX + 1 && y >= tip && y <= handY, (x) => tone(MATERIALS.steel, x <= handX ? 1 : 0.5));
      p.rect(handX - 3, handY - 1, handX + 3, handY - 1, tone(MATERIALS.gold, 0.7));
      break;
    }
    case 'torch':
      p.box({ x0: handX - 1, y0: handY - 6, x1: handX + 1, y1: handY + 2 }, MATERIALS.wood);
      drawFlames(p, rng, handX + 0.5, handY - 6, 3, Math.max(4, Math.min(Math.round(fh * 0.25), handY - 9)));
      break;
    case 'orb':
      p.blob(handX + 0.5, handY - Math.max(2, fh * 0.07) - 1, Math.max(2, fh * 0.07), Math.max(2, fh * 0.07), MATERIALS.gold);
      break;
    case 'staff': {
      const top = Math.max(5, handY - Math.round(fh * 0.3));
      p.box({ x0: handX - 1, y0: top, x1: handX + 1, y1: standY }, MATERIALS.wood, { light: (u) => 0.9 - u * 0.6 });
      p.blob(handX + 0.5, top - 1, 2, 2, MATERIALS.spray);
      break;
    }
    case 'book':
      p.box({ x0: handX - 3, y0: handY - 4, x1: handX + 3, y1: handY + 1 }, CLOTHS.red, { light: (u) => 0.9 - u * 0.4 });
      p.rect(handX - 2, handY - 3, handX + 2, handY - 3, 49);
      break;
  }
}
