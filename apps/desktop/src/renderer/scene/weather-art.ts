import { Rectangle, Texture, TextureSource } from 'pixi.js';
import { streakOffsets } from '../game/weather-model.js';

/** Streak sizes in art pixels: a light rain's and a storm's heavier, more slanted one. */
const LIGHT_STREAK = { length: 9, slant: 0.4 };
const HEAVY_STREAK = { length: 11, slant: 0.6 };
/** Splashes, as pixel maps ('h' is a painted pixel); the bottom row is the ground. */
const GROUND_SPLASH = [['.h.', 'h.h'], ['h...h']];
const WATER_SPLASH = [['.hhh.', 'h...h', '.hhh.'], ['..hhh..', '.h...h.', 'h.....h', '.h...h.', '..hhh..']];

const FOG = { width: 160, height: 18 };
/** The alpha of each fog level, from clear to thickest. */
const FOG_ALPHAS = [0, 0.07, 0.13, 0.19, 0.25, 0.3];
/** Level of each row of a fog band from top to bottom, before the wave is added. */
const FOG_ROWS = [0, 1, 2, 3, 4, 4, 5, 5, 4, 4, 3, 2, 1, 0];
const FOG_EDGE = 16;
/** 2 x 2 dither thresholds: the soft ends of a band are a checker pattern, not a gradient. */
const BAYER = [0.125, 0.625, 0.875, 0.375];

const GLOW_SIZE = 80;
/** Lamp glow: hard rings out from the middle (distance, alpha), so it stays pixel art. */
const GLOW_RINGS: readonly (readonly [number, number])[] = [[6, 0.3], [12, 0.22], [20, 0.15], [30, 0.085], [40, 0.045]];

export interface WeatherFrames {
  readonly streakLight: Texture;
  readonly streakHeavy: Texture;
  readonly ground: readonly [Texture, Texture];
  readonly water: readonly [Texture, Texture];
  readonly fog: Texture;
  readonly glow: Texture;
  /** A solid block, scaled to fill the screen for tints and flashes. */
  readonly white: Texture;
  readonly fogSize: { readonly width: number; readonly height: number };
}

interface Cell {
  readonly width: number;
  readonly height: number;
  readonly paint: (context: CanvasRenderingContext2D, x: number, y: number) => void;
}

/**
 * Every picture the weather uses, drawn in code onto one small canvas with the theme's colours, so
 * rain, splashes, fog, flashes and tints all batch into a single draw call.
 */
export function drawWeatherArt(style: CSSStyleDeclaration): { frames: WeatherFrames; source: TextureSource } {
  const get = (name: string, fallback: string): string => style.getPropertyValue(name).trim() || fallback;
  const rain = get('--c-rain', '#a9c1de');
  const rainTip = get('--c-rain-hi', '#e6f0fb');
  const splash = get('--c-splash', '#d5e4f4');
  const fog = get('--c-fog-band', '#eef2ee');
  const lamp = get('--c-lamp', '#ffc86b');

  const streak = (spec: { length: number; slant: number }): Cell => {
    const offsets = streakOffsets(spec.length, spec.slant);
    const reach = Math.abs(offsets[0] ?? 0);
    return {
      width: reach * 2 + 1,
      height: spec.length,
      paint: (context, x, y) => {
        offsets.forEach((offset, row) => {
          context.fillStyle = row === spec.length - 1 ? rainTip : rain;
          context.fillRect(x + reach + offset, y + row, 1, 1);
        });
      },
    };
  };
  const pixelMap = (rows: readonly string[]): Cell => {
    const width = Math.max(...rows.map((row) => row.length));
    return {
      width,
      height: rows.length,
      paint: (context, x, y) => {
        context.fillStyle = splash;
        rows.forEach((row, ry) => [...row].forEach((char, rx) => char === 'h' && context.fillRect(x + rx, y + ry, 1, 1)));
      },
    };
  };
  const cells: Record<string, Cell> = {
    streakLight: streak(LIGHT_STREAK),
    streakHeavy: streak(HEAVY_STREAK),
    ground0: pixelMap(GROUND_SPLASH[0] as string[]),
    ground1: pixelMap(GROUND_SPLASH[1] as string[]),
    water0: pixelMap(WATER_SPLASH[0] as string[]),
    water1: pixelMap(WATER_SPLASH[1] as string[]),
    fog: { width: FOG.width, height: FOG.height, paint: (context, x, y) => paintFog(context, x, y, fog) },
    glow: { width: GLOW_SIZE, height: GLOW_SIZE, paint: (context, x, y) => paintGlow(context, x, y, lamp) },
    white: { width: 4, height: 4, paint: (context, x, y) => {
      context.fillStyle = '#ffffff';
      context.fillRect(x, y, 4, 4);
    } },
  };
  // One column of cells with a spare pixel between them, so nearest sampling never reaches a neighbour.
  const names = Object.keys(cells);
  const width = Math.max(...names.map((name) => (cells[name] as Cell).width));
  const height = names.reduce((sum, name) => sum + (cells[name] as Cell).height + 1, 0);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas is not available');
  const source = TextureSource.from(canvas);
  source.scaleMode = 'nearest';
  const textures: Record<string, Texture> = {};
  let y = 0;
  for (const name of names) {
    const cell = cells[name] as Cell;
    cell.paint(context, 0, y);
    textures[name] = new Texture({ source, frame: new Rectangle(0, y, cell.width, cell.height) });
    y += cell.height + 1;
  }
  source.update();
  const t = (name: string): Texture => textures[name] as Texture;
  return {
    source,
    frames: {
      streakLight: t('streakLight'),
      streakHeavy: t('streakHeavy'),
      ground: [t('ground0'), t('ground1')],
      water: [t('water0'), t('water1')],
      fog: t('fog'),
      glow: t('glow'),
      white: t('white'),
      fogSize: FOG,
    },
  };
}

/** A drifting band: rows in hard alpha steps with a wavy edge, ends dithered away. */
function paintFog(context: CanvasRenderingContext2D, left: number, top: number, colour: string): void {
  context.fillStyle = colour;
  for (let x = 0; x < FOG.width; x++) {
    const wave = Math.round(1.5 * Math.sin(x * 0.09));
    const edge = Math.min(1, Math.min(x, FOG.width - 1 - x) / FOG_EDGE);
    for (let y = 0; y < FOG.height; y++) {
      const base = FOG_ROWS[y - 2 - wave];
      if (base === undefined || base === 0) continue;
      const level = Math.floor(base * edge + (BAYER[(x & 1) + 2 * (y & 1)] as number));
      const alpha = FOG_ALPHAS[Math.min(level, FOG_ALPHAS.length - 1)] as number;
      if (alpha <= 0) continue;
      context.globalAlpha = alpha;
      context.fillRect(left + x, top + y, 1, 1);
    }
  }
  context.globalAlpha = 1;
}

function paintGlow(context: CanvasRenderingContext2D, left: number, top: number, colour: string): void {
  context.fillStyle = colour;
  const middle = (GLOW_SIZE - 1) / 2;
  for (let y = 0; y < GLOW_SIZE; y++) {
    for (let x = 0; x < GLOW_SIZE; x++) {
      const distance = Math.hypot(x - middle, y - middle);
      const ring = GLOW_RINGS.find(([reach]) => distance < reach);
      if (!ring) continue;
      context.globalAlpha = ring[1];
      context.fillRect(left + x, top + y, 1, 1);
    }
  }
  context.globalAlpha = 1;
}
