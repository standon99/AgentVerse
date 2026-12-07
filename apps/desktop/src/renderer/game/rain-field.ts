import { particleCount, PERFORMANCE_LEVELS, type Ambience } from './performance.js';
import { seededRandom } from './weather-model.js';

/** What a drop is drawing as: the falling streak, or one of two frames of the splash where it landed. */
export const DROP_STREAK = 0;
export const DROP_GROUND_1 = 1;
export const DROP_GROUND_2 = 2;
export const DROP_WATER_1 = 3;
export const DROP_WATER_2 = 4;

/** Firm limit on drops at once, however large the window and however far out the zoom. */
export const RAIN_CAP = 360;
/** Reduced motion draws a sparse, still pattern. */
export const RAIN_STATIC_CAP = 90;
/** One drop per this many art pixels squared at full strength. */
const DROP_CELL = 1100;
/** How far a drop falls, in art pixels. */
const FALL_ART = 110;
const SPLASH_FRAME_MS = 70;
/** Chance to look again for a spot when a drop would land on dry ground, so water gets more rings. */
const WATER_REROLL = 0.4;

/** What the field needs to know about the view each frame. Written by the caller, reused. */
export interface RainView {
  /** Screen pixels. */
  width: number;
  height: number;
  /** Screen pixels per art pixel of rain (whole). */
  scale: number;
  /** Horizontal art pixels per vertical one. */
  slant: number;
  waterAt: (screenX: number, screenY: number) => boolean;
}

/** How many drops to show: scaled to the visible area and the pixel size, and capped. */
export function rainCount(level: number, width: number, height: number, scale: number, still: boolean, fraction: Ambience['weatherParticles'] = PERFORMANCE_LEVELS.full.weatherParticles): number {
  const cells = (width * height) / (scale * scale * DROP_CELL);
  const count = Math.ceil(level * cells);
  const capped = still ? Math.min(RAIN_STATIC_CAP, Math.ceil(count / 3)) : Math.min(RAIN_CAP, count);
  return particleCount(capped, fraction);
}

/**
 * Rain as preallocated arrays: each drop falls to a landing spot chosen at random on screen,
 * splashes there for two short frames, then is recycled with a new spot. Nothing is allocated
 * after construction. The scene copies x, y and shape onto sprites.
 */
export class RainField {
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly shape: Uint8Array;
  private readonly landX: Float32Array;
  private readonly landY: Float32Array;
  private readonly age: Float32Array;
  private readonly fallMs: Float32Array;
  private readonly water: Uint8Array;
  private readonly random: () => number;

  constructor(
    readonly capacity: number,
    seed: number,
  ) {
    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.shape = new Uint8Array(capacity);
    this.landX = new Float32Array(capacity);
    this.landY = new Float32Array(capacity);
    this.age = new Float32Array(capacity);
    this.fallMs = new Float32Array(capacity);
    this.water = new Uint8Array(capacity);
    this.random = seededRandom(seed);
  }

  /** Spreads drops `from` to `count` over the whole cycle, so rain begins looking like rain. `falling` keeps every one in the air (a still picture). */
  scatter(count: number, view: RainView, falling: boolean, from = 0): void {
    for (let i = from; i < Math.min(count, this.capacity); i++) {
      this.respawn(i, view);
      const cycle = this.fallMs[i] as number + 2 * SPLASH_FRAME_MS;
      this.age[i] = falling ? (0.1 + 0.8 * this.random()) * (this.fallMs[i] as number) : this.random() * cycle;
      this.place(i, view);
    }
  }

  /** Moves the first `count` drops on by `deltaMs`. */
  step(deltaMs: number, count: number, view: RainView): void {
    const n = Math.min(count, this.capacity);
    for (let i = 0; i < n; i++) {
      this.age[i] = (this.age[i] as number) + deltaMs;
      if ((this.age[i] as number) >= (this.fallMs[i] as number) + 2 * SPLASH_FRAME_MS) this.respawn(i, view);
      this.place(i, view);
    }
  }

  private respawn(i: number, view: RainView): void {
    const lean = FALL_ART * view.scale * view.slant;
    let x = this.random() * (view.width + lean);
    let y = this.random() * view.height;
    let wet = view.waterAt(x, y);
    if (!wet && this.random() < WATER_REROLL) {
      x = this.random() * (view.width + lean);
      y = this.random() * view.height;
      wet = view.waterAt(x, y);
    }
    this.landX[i] = x;
    this.landY[i] = y;
    this.water[i] = wet ? 1 : 0;
    // Drops vary a little in speed, so they do not fall in step.
    const speed = 130 + 200 * view.slant;
    this.fallMs[i] = (FALL_ART / (speed * (0.85 + 0.3 * this.random()))) * 1000;
    this.age[i] = 0;
  }

  private place(i: number, view: RainView): void {
    const age = this.age[i] as number;
    const fall = this.fallMs[i] as number;
    const landX = this.landX[i] as number;
    const landY = this.landY[i] as number;
    if (age < fall) {
      const left = (1 - age / fall) * FALL_ART * view.scale;
      this.x[i] = Math.round(landX - left * view.slant);
      this.y[i] = Math.round(landY - left);
      this.shape[i] = DROP_STREAK;
      return;
    }
    const frame = age - fall < SPLASH_FRAME_MS ? 0 : 1;
    this.x[i] = Math.round(landX);
    this.y[i] = Math.round(landY);
    this.shape[i] = (this.water[i] === 1 ? DROP_WATER_1 : DROP_GROUND_1) + frame;
  }
}
