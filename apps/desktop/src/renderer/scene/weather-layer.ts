import { Container, Sprite, type Texture } from 'pixi.js';
import type { DayPhaseName, WeatherName } from '@agent-village/protocol';
import { particleCount, PERFORMANCE_LEVELS, type Ambience } from '../game/performance.js';
import { DROP_GROUND_1, DROP_STREAK, DROP_WATER_1, RAIN_CAP, RainField, rainCount, type RainView } from '../game/rain-field.js';
import {
  LightningClock,
  SkyBlend,
  emptyLevels,
  fogBandX,
  fogOnScreen,
  parseColour,
  seededRandom,
  skyTarget,
  skyVeil,
  type SkyColours,
} from '../game/weather-model.js';
import type { WeatherFrames } from './weather-art.js';

/** What the weather needs to know about the screen. Written by the scene each frame, reused. */
export interface SkyView {
  width: number;
  height: number;
  zoom: number;
  offsetX: number;
  waterAt: (screenX: number, screenY: number) => boolean;
}

/** The app supplies the map bounds and the camera axis that rain does not use. */
export type WeatherAmbience = Ambience & {
  readonly fogWorld?: { readonly width: number; readonly height: number; readonly offsetY: number };
};

const BANDS = 9;
/** World pixels per fog pixel. */
const FOG_SCALE = 4;
/** Fog drifts this many art pixels a second, a little differently per band. */
const FOG_DRIFT = [3, 5];
const FLASH_ALPHA = 0.42;
/** Fixed seeds: the same sky pattern every run. */
const SEED = 0x5eed;

/**
 * The weather over the village: one flat tint for the sky and time of day, world-space fog
 * bands, rain with its splashes, and lightning, all from one batched texture. It is built to cost
 * nothing when idle: in clear daytime it is hidden and `update` returns at once; a steady tint
 * (cloud, night) is set once; only falling rain, drifting fog and lightning work every frame, and
 * under reduced motion even those are laid out once and left still.
 */
export class WeatherLayer {
  /** The tint, drawn over the world and under the lamp glows. */
  readonly grade = new Container();
  /** Fog, rain and flashes, over everything in the scene. */
  readonly overlay = new Container();
  private readonly tint: Sprite;
  private readonly flash: Sprite;
  private readonly bands: Sprite[] = [];
  private readonly bandPhase = new Float32Array(BANDS);
  private readonly bandSpeed = new Float32Array(BANDS);
  private readonly bandRow = new Float32Array(BANDS);
  private readonly bandAlpha = new Float32Array(BANDS);
  private readonly drops: Sprite[] = [];
  private readonly rain = new RainField(RAIN_CAP, SEED);
  private readonly rainView: RainView;
  private readonly lightning = new LightningClock(SEED + 1);
  private readonly blend = new SkyBlend();
  private readonly target = emptyLevels();
  private readonly colours: SkyColours;
  private readonly flashColour: number;
  private weather: WeatherName | undefined;
  private phase: DayPhaseName | undefined;
  private reduced = false;
  private particleFraction: Ambience['weatherParticles'] = PERFORMANCE_LEVELS.full.weatherParticles;
  private settled = false;
  private first = true;
  private appliedKey = -1;
  /** A number standing for the window size and pixel size the still picture was laid out for (not a string: it is compared every frame). */
  private laidOutFor = -1;
  private visibleDrops = 0;
  private dropCount = 0;
  /** The pixel size the drops were last scattered at (0 before the first time). */
  private scatterScale = 0;
  private fogMs = 0;
  private fogBands = 0;
  private fogZoom = 0;
  private fogOffsetX = 0;
  private fogOffsetY = 0;
  private fogMapWidth = 0;
  private fogMapHeight = 0;
  private moving = false;
  private shownWidth = 0;
  private shownHeight = 0;

  constructor(
    private readonly frames: WeatherFrames,
    style: CSSStyleDeclaration,
    private readonly view: SkyView,
  ) {
    const colour = (name: string, fallback: string): number => parseColour(style.getPropertyValue(name) || fallback);
    this.colours = {
      shade: colour('--c-sky-shade', '#1f2c4a'),
      mist: colour('--c-sky-mist', '#dfe6e4'),
      dawn: colour('--c-sky-dawn', '#f2a07a'),
      dusk: colour('--c-sky-dusk', '#e8843c'),
      night: colour('--c-sky-night', '#121d45'),
    };
    this.flashColour = colour('--c-sky-flash', '#f4f6ff');
    this.rainView = { width: 0, height: 0, scale: 2, slant: 0.4, waterAt: view.waterAt };
    this.tint = new Sprite(frames.white);
    this.flash = new Sprite(frames.white);
    this.flash.tint = this.flashColour;
    this.tint.visible = false;
    this.flash.visible = false;
    this.grade.addChild(this.tint);
    const random = seededRandom(SEED + 2);
    for (let i = 0; i < BANDS; i++) {
      const band = new Sprite(frames.fog);
      band.scale.set(FOG_SCALE);
      band.visible = false;
      this.bands.push(band);
      this.bandPhase[i] = random();
      this.bandSpeed[i] = (FOG_DRIFT[0] as number) + random() * ((FOG_DRIFT[1] as number) - (FOG_DRIFT[0] as number));
      this.bandRow[i] = (i + 0.2 + random() * 0.6) / BANDS;
      this.bandAlpha[i] = 0.6 + 0.4 * random();
      this.overlay.addChild(band);
    }
    this.overlay.addChild(this.flash);
    this.overlay.visible = false;
    this.grade.visible = false;
  }

  /** How brightly lamp posts should glow, in steps. */
  get lampLevel(): number {
    return this.blend.shown('lamps');
  }

  /** Brings the sky up to date. Cheap to call every frame: it returns at once when nothing changes. */
  update(deltaMs: number, weather: WeatherName, phase: DayPhaseName, ambience: WeatherAmbience): void {
    const view = this.view;
    const reduced = ambience.reducedMotion;
    const fogWorld = ambience.fogWorld;
    if (ambience.weatherParticles !== this.particleFraction) {
      this.particleFraction = ambience.weatherParticles;
      this.appliedKey = -1;
      this.laidOutFor = -1;
    }
    if (weather !== this.weather || phase !== this.phase) {
      this.weather = weather;
      this.phase = phase;
      skyTarget(weather, phase, this.target);
      this.settled = false;
    }
    if (reduced !== this.reduced) {
      this.reduced = reduced;
      this.settled = false;
      this.laidOutFor = -1;
    }
    const layout = view.width * 100003 + view.height * 31 + Math.max(1, Math.round(view.zoom));
    const fogViewChanged = this.fogBands > 0 && fogWorld !== undefined &&
      (this.fogZoom !== view.zoom || this.fogOffsetX !== view.offsetX || this.fogOffsetY !== fogWorld.offsetY ||
        this.fogMapWidth !== fogWorld.width || this.fogMapHeight !== fogWorld.height);
    if (this.settled && !this.moving && this.laidOutFor === layout && !fogViewChanged) return;

    if (!this.settled) {
      const instant = reduced || this.first;
      this.first = false;
      if (instant) this.blend.snap(this.target);
      else this.blend.step(this.target, deltaMs);
      this.settled = this.blend.isAt(this.target);
    }
    if (view.width !== this.shownWidth || view.height !== this.shownHeight) {
      this.shownWidth = view.width;
      this.shownHeight = view.height;
      this.tint.width = view.width;
      this.tint.height = view.height;
      this.flash.width = view.width;
      this.flash.height = view.height;
    }
    const key = this.blend.key();
    if (key !== this.appliedKey) {
      this.appliedKey = key;
      this.applyLevels();
    }
    const levels = this.blend.levels;
    const raining = levels.rain > 0;
    const fogging = levels.fog > 0;
    this.moving = !this.settled || ((raining || fogging || levels.lightning > 0) && !reduced);
    if (reduced) {
      // A still picture, made once per window size and zoom.
      if (this.laidOutFor !== layout) {
        this.laidOutFor = layout;
        this.fogMs = 0;
        if (raining) this.layoutRain(true);
      }
      if (fogging && fogWorld) this.driftFog(0, fogWorld);
      this.lightning.step(0, false);
      this.flash.visible = false;
      return;
    }
    this.laidOutFor = layout;
    if (raining) this.fallRain(deltaMs);
    if (fogging && fogWorld) {
      this.fogMs += deltaMs;
      this.driftFog(this.fogMs, fogWorld);
    }
    const strength = this.lightning.step(deltaMs, weather === 'storm' && levels.lightning >= 1 &&
      this.particleFraction !== PERFORMANCE_LEVELS.eco.weatherParticles);
    this.flash.visible = strength > 0;
    this.flash.alpha = strength * FLASH_ALPHA;
  }

  /** The discrete things that change only when a level steps: the tint, how many drops, how many fog bands. */
  private applyLevels(): void {
    const shown = (channel: Parameters<SkyBlend['shown']>[0]): number => this.blend.shown(channel);
    const veil = skyVeil(shown, this.colours);
    this.tint.visible = veil.alpha > 0;
    this.tint.tint = veil.colour;
    this.tint.alpha = veil.alpha;
    this.grade.visible = this.tint.visible;
    const fog = shown('fog');
    this.fogBands = particleCount(Math.ceil(fog * BANDS - 1e-9), this.particleFraction);
    this.bands.forEach((band, i) => {
      band.visible = false;
      band.alpha = (this.bandAlpha[i] as number) * (0.4 + 0.6 * fog);
    });
    if (shown('rain') === 0) {
      this.dropCount = 0;
      this.syncDropVisibility();
    }
    this.overlay.visible = this.fogBands > 0 || shown('rain') > 0 || this.blend.levels.lightning > 0;
  }

  private currentDropCount(): number {
    const view = this.view;
    return rainCount(this.blend.shown('rain'), view.width, view.height, this.pixelScale(), this.reduced, this.particleFraction);
  }

  private pixelScale(): number {
    return Math.max(1, Math.round(this.view.zoom));
  }

  private syncDropVisibility(): void {
    while (this.drops.length < this.dropCount) {
      const drop = new Sprite(this.frames.streakLight);
      drop.anchor.set(0.5, 1);
      drop.visible = false;
      drop.scale.set(this.pixelScale());
      this.overlay.addChildAt(drop, this.bands.length + this.drops.length);
      this.drops.push(drop);
    }
    for (let i = this.dropCount; i < this.visibleDrops; i++) (this.drops[i] as Sprite).visible = false;
    for (let i = this.visibleDrops; i < this.dropCount; i++) (this.drops[i] as Sprite).visible = true;
    this.visibleDrops = this.dropCount;
  }

  private viewForRain(): RainView {
    const rv = this.rainView;
    rv.width = this.view.width;
    rv.height = this.view.height;
    rv.scale = this.pixelScale();
    rv.slant = this.blend.levels.slant;
    return rv;
  }

  /** (Re)scatters the drops over the window: first load, a new window size, a new zoom, or a still picture. */
  private layoutRain(still: boolean): void {
    this.dropCount = this.currentDropCount();
    this.syncDropVisibility();
    this.scatterScale = this.pixelScale();
    this.rain.scatter(this.dropCount, this.viewForRain(), still);
    this.copyDrops();
  }

  private fallRain(deltaMs: number): void {
    const scale = this.pixelScale();
    const count = this.currentDropCount();
    const before = this.dropCount;
    if (count !== before || scale !== this.scatterScale) {
      this.dropCount = count;
      this.syncDropVisibility();
      // A ramp up only starts the new drops; the ones already falling carry on. A new pixel size starts them all again.
      const all = scale !== this.scatterScale;
      this.scatterScale = scale;
      this.rain.scatter(count, this.viewForRain(), false, all ? 0 : before);
    }
    this.rain.step(deltaMs, this.dropCount, this.viewForRain());
    this.copyDrops();
  }

  /** Copies the field onto the sprites: positions, and the picture each drop is showing. */
  private copyDrops(): void {
    const scale = this.pixelScale();
    const heavy = this.blend.levels.slant > 0.5;
    const { x, y, shape } = this.rain;
    for (let i = 0; i < this.dropCount; i++) {
      const drop = this.drops[i] as Sprite;
      const kind = shape[i] as number;
      let texture: Texture;
      if (kind === DROP_STREAK) texture = heavy ? this.frames.streakHeavy : this.frames.streakLight;
      else if (kind >= DROP_WATER_1) texture = this.frames.water[kind - DROP_WATER_1] as Texture;
      else texture = this.frames.ground[kind - DROP_GROUND_1] as Texture;
      drop.texture = texture;
      if (drop.scale.x !== scale) drop.scale.set(scale);
      drop.position.set(x[i] as number, y[i] as number);
    }
  }

  private driftFog(elapsedMs: number, map: NonNullable<WeatherAmbience['fogWorld']>): void {
    const view = this.view;
    this.fogZoom = view.zoom;
    this.fogOffsetX = view.offsetX;
    this.fogOffsetY = map.offsetY;
    this.fogMapWidth = map.width;
    this.fogMapHeight = map.height;
    const bandWidth = this.frames.fogSize.width * FOG_SCALE;
    const bandHeight = this.frames.fogSize.height * FOG_SCALE;
    const stride = 1 / this.particleFraction;
    for (let i = 0; i < this.fogBands * stride; i += stride) {
      const band = this.bands[i] as Sprite;
      const x = fogBandX(this.bandPhase[i] as number, (this.bandSpeed[i] as number) * FOG_SCALE, elapsedMs, map.width, bandWidth);
      const y = (this.bandRow[i] as number) * map.height - bandHeight / 2;
      const position = fogOnScreen(x, y, bandWidth, bandHeight, view, map.offsetY);
      band.visible = position !== undefined;
      if (position) {
        band.position.set(position.x, position.y);
        band.scale.set(FOG_SCALE * view.zoom);
      }
    }
  }

  destroy(): void {
    this.grade.destroy({ children: true });
    this.overlay.destroy({ children: true });
  }
}
