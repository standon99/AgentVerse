import type { PlaceableInfo, WorldFeature } from '@agent-village/protocol';
import { animalFrame } from '../art/animals.js';
import { featureParts, type Surroundings } from '../art/feature-parts.js';
import type { TerrainGrid } from '../art/terrain-painter.js';
import type { VillageArt } from '../art/village-art.js';
import { TILE_PX } from '../game/world-geometry.js';

/** Side of a palette icon, in CSS pixels. */
export const ICON_SIZE = 48;

/** Scales that keep pixel art crisp, from largest to smallest. */
const SCALES = [3, 2, 1, 0.5, 1 / 3, 0.25];

/** Cells each way of the small field a ground swatch is cut from. */
const FIELD_CELLS = 3;

/** Nothing stands around a palette picture. */
const ALONE: Surroundings = { kindAt: () => null, idAt: () => null, waterAt: () => 0 };

type Pictogram = readonly string[];

/** Pixel pictures for things that become ground, where there is no sprite: one character per pixel. */
const ROAD: Pictogram = ['..........', 'wwwwwwwwww', 'wWwWwWwWwW', 'wwwwwwwwww', '..........', 'wwwwwwwwww', 'wWwWwWwWwW', 'wwwwwwwwww', '..........', '..........'];
const PLOT: Pictogram = ['bbbbbbbbbb', 'bgbgbgbgbg', 'bbbbbbbbbb', 'bbgbgbgbgb', 'bbbbbbbbbb', 'bgbgbgbgbg', 'bbbbbbbbbb', 'bbgbgbgbgb', 'bbbbbbbbbb', 'bbbbbbbbbb'];
/** A plain tile: for a ground when there is no tile art to cut a swatch from. */
const PLAIN: Pictogram = Array.from({ length: 10 }, () => 'wwwwwwwwww');
/** A question mark on a plain tile: for a custom kind that has no art yet. */
const UNKNOWN: Pictogram = ['kkkkkkkkkk', 'kssssssssk', 'ksshhhhssk', 'kshsssshsk', 'ksssssshsk', 'kssssshssk', 'ksssshsssk', 'kssssssssk', 'ksssshsssk', 'kkkkkkkkkk'];
const COLOURS: Readonly<Record<string, string>> = {
  w: '--c-paper-lo',
  W: '--c-wood-hi',
  b: '--c-wood',
  g: '--c-accent',
  k: '--c-ink',
  s: '--c-slot',
  h: '--c-slot-text',
};

/**
 * Small pictures of what the palette offers, drawn from the same sprites as the village so a hut
 * in the palette is the hut on the map. Things that become ground (a road, a farm plot) have no
 * sprite and get a pixel picture in the theme's colours; a custom kind with no art yet gets a
 * neutral tile with a question mark.
 */
export class PaletteArt {
  private readonly cache = new Map<string, HTMLCanvasElement>();

  constructor(private readonly art: VillageArt | undefined) {}

  /** A fresh canvas holding the entry's picture (a copy, so one entry can be shown twice). */
  icon(entry: PlaceableInfo): HTMLCanvasElement {
    const key = `${entry.id}:${entry.feature ?? ''}:${entry.ground ?? ''}:${entry.animal ?? ''}`;
    let drawn = this.cache.get(key);
    if (!drawn) {
      drawn = this.draw(entry);
      this.cache.set(key, drawn);
    }
    const copy = document.createElement('canvas');
    copy.width = drawn.width;
    copy.height = drawn.height;
    copy.getContext('2d')?.drawImage(drawn, 0, 0);
    copy.className = 'palette-icon-canvas';
    copy.setAttribute('aria-hidden', 'true');
    return copy;
  }

  private draw(entry: PlaceableInfo): HTMLCanvasElement {
    const animal = entry.animal !== null ? this.drawAnimal(entry.animal) : undefined;
    if (animal) return animal;
    const sprite = entry.feature !== null ? this.drawSprite(entry) : undefined;
    if (sprite) return sprite;
    if (entry.category === 'ground' && entry.ground !== null) return this.drawGround(entry.ground) ?? pictogram(PLAIN);
    if (entry.ground === 'road') return pictogram(ROAD);
    if (entry.ground !== null) return pictogram(PLOT);
    return pictogram(UNKNOWN);
  }

  /**
   * A swatch of a ground, cut from the same tile art the map is painted with: a small field of
   * that ground alone is painted the way the terrain layer does, and its middle tile (clear of the
   * edge, where corner tiles would blend with nothing) is scaled up to fill the icon.
   */
  private drawGround(ground: string): HTMLCanvasElement | undefined {
    const art = this.art;
    if (!art) return undefined;
    const tile = art.painter.tileSize;
    const field = document.createElement('canvas');
    field.width = tile * FIELD_CELLS;
    field.height = tile * FIELD_CELLS;
    const fieldContext = field.getContext('2d');
    if (!fieldContext) return undefined;
    fieldContext.imageSmoothingEnabled = false;
    const grid: TerrainGrid = { width: FIELD_CELLS, height: FIELD_CELLS, ground: () => ground, depth: () => 0 };
    for (const op of art.painter.ops(grid, { x0: 0, y0: 0, x1: FIELD_CELLS, y1: FIELD_CELLS })) {
      if (op.kind === 'sheet') {
        const sheet = art.terrainSheets.get(op.file);
        if (sheet) fieldContext.drawImage(sheet, op.sx, op.sy, op.w, op.h, op.x, op.y, op.w, op.h);
      } else {
        const decal = art.decals.get(op.file);
        if (decal) fieldContext.drawImage(decal, op.x, op.y);
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = ICON_SIZE;
    canvas.height = ICON_SIZE;
    const context = canvas.getContext('2d');
    if (!context) return canvas;
    context.imageSmoothingEnabled = false;
    context.drawImage(field, tile, tile, tile, tile, 0, 0, ICON_SIZE, ICON_SIZE);
    return canvas;
  }

  /** An animal's picture: the south-facing idle frame of the first colour the theme uses. */
  private drawAnimal(species: string): HTMLCanvasElement | undefined {
    const art = this.art;
    const def = art?.manifest.animals?.[art.theme.animals?.[species]?.sprite ?? species];
    if (!art || !def) return undefined;
    const variant = art.theme.animals?.[species]?.variants[0] ?? def.defaultVariant;
    const sheet = art.sprites.animalSheet(species, variant);
    if (!sheet) return undefined;
    const f = animalFrame(def, 'idle', 's', 0, variant);
    const fit = ICON_SIZE / Math.max(f.w, f.h);
    const scale = SCALES.find((s) => s <= fit) ?? SCALES[SCALES.length - 1] ?? 1;
    const canvas = document.createElement('canvas');
    canvas.width = ICON_SIZE;
    canvas.height = ICON_SIZE;
    const context = canvas.getContext('2d');
    if (!context) return canvas;
    context.imageSmoothingEnabled = false;
    context.drawImage(art.sprites.canvas, sheet.x + f.sx, sheet.y + f.sy, f.w, f.h, Math.floor((ICON_SIZE - f.w * scale) / 2), Math.floor(ICON_SIZE - f.h * scale - 2), f.w * scale, f.h * scale);
    return canvas;
  }

  private drawSprite(entry: PlaceableInfo): HTMLCanvasElement | undefined {
    const art = this.art;
    if (!art || entry.feature === null) return undefined;
    const feature = { id: 'palette', kind: entry.feature, x: 0, y: 0, ...(entry.footprint.w > 1 ? { w: entry.footprint.w } : {}), ...(entry.footprint.h > 1 ? { h: entry.footprint.h } : {}) };
    const placed: { frame: { x: number; y: number; w: number; h: number }; left: number; top: number; deck: boolean }[] = [];
    let hasOverlays = false;
    const isDam = entry.feature === 'dam';
    const features: WorldFeature[] = isDam ? [0, 1, 2].map((x) => ({
      ...feature, x, damGroup: 'palette', dam: { axis: 'row', spillway: x === 1 },
    })) : [feature];
    const around: Surroundings = isDam ? { ...ALONE, damGroupAt: (x, y) => y === 0 && x >= 0 && x <= 2 ? 'palette' : undefined } : ALONE;
    for (const plan of features.flatMap((item) => featureParts(art.manifest, art.theme, item, around))) {
      const frame = art.sprites.frame(plan.id);
      if (!frame) continue;
      const [ax, ay] = plan.definition.anchor ?? [frame.w / 2, frame.h];
      const left = plan.tileX * TILE_PX + TILE_PX / 2 - ax;
      const top = plan.tileY * TILE_PX + TILE_PX - ay;
      const deck = plan.layer === 'deck';
      placed.push({ frame, left, top, deck });
      for (const animation of plan.definition.animations ?? []) {
        const first = art.sprites.buildingStrip(plan.id, animation.id)[0];
        if (!first) continue;
        hasOverlays = true;
        placed.push({ frame: first, left: left + animation.offset[0], top: top + animation.offset[1], deck });
      }
    }
    if (placed.length === 0) return undefined;
    const x0 = Math.min(...placed.map((p) => p.left));
    const y0 = Math.min(...placed.map((p) => p.top));
    const x1 = Math.max(...placed.map((p) => p.left + p.frame.w));
    const y1 = Math.max(...placed.map((p) => p.top + p.frame.h));
    const fit = Math.min(ICON_SIZE / (x1 - x0), (ICON_SIZE - (hasOverlays ? 2 : 0)) / (y1 - y0));
    // Keep the entire assembled picture in view, even when a flag sits above a tall tower.
    const scale = SCALES.find((s) => s <= fit) ?? (hasOverlays ? fit : SCALES[SCALES.length - 1] ?? 1);
    const canvas = document.createElement('canvas');
    canvas.width = ICON_SIZE;
    canvas.height = ICON_SIZE;
    const context = canvas.getContext('2d');
    if (!context) return canvas;
    context.imageSmoothingEnabled = false;
    // Centred, standing on the bottom edge like things stand on the map.
    const offsetX = Math.floor((ICON_SIZE - (x1 - x0) * scale) / 2);
    const offsetY = Math.floor(ICON_SIZE - (y1 - y0) * scale - 2);
    for (const p of [...placed].sort((a, b) => Number(b.deck) - Number(a.deck))) {
      context.drawImage(art.sprites.canvas, p.frame.x, p.frame.y, p.frame.w, p.frame.h, offsetX + (p.left - x0) * scale, offsetY + (p.top - y0) * scale, p.frame.w * scale, p.frame.h * scale);
    }
    return canvas;
  }
}

/** Draws a pixel picture centred in an icon, each pixel a few canvas pixels, coloured from the theme. */
function pictogram(map: Pictogram): HTMLCanvasElement {
  const style = getComputedStyle(document.documentElement);
  const canvas = document.createElement('canvas');
  canvas.width = ICON_SIZE;
  canvas.height = ICON_SIZE;
  const context = canvas.getContext('2d');
  if (!context) return canvas;
  const size = Math.max(1, Math.floor(ICON_SIZE / Math.max(map.length, map[0]?.length ?? 1)));
  const left = Math.floor((ICON_SIZE - (map[0]?.length ?? 0) * size) / 2);
  const top = Math.floor((ICON_SIZE - map.length * size) / 2);
  map.forEach((row, y) =>
    [...row].forEach((char, x) => {
      const variable = COLOURS[char];
      if (!variable) return;
      context.fillStyle = style.getPropertyValue(variable).trim();
      context.fillRect(left + x * size, top + y * size, size, size);
    }),
  );
  return canvas;
}
