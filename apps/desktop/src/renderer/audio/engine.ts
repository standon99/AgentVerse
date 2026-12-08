import type { DayPhaseName, WeatherName } from '@agentverse/protocol';
import { seededRandom } from '../game/weather-model.js';
import type { PerformanceLevel } from '../game/performance.js';
import { AmbientBlend } from './ambience.js';
import { BlowVoices, type WorkKind } from './blows.js';
import { MasterLevel } from './master-level.js';
import type { AudioContextLike, GainLike, Playing } from './context.js';
import { EVENT_VOICES, EVENT_VOICES_ECO } from './events.js';
import { BIRDS_LOOP, CRICKETS_LOOP, LoopLayer } from './loops.js';
import { SAMPLE_FILES, SampleBank, type FetchFile } from './samples.js';
import {
  BODY_GAIN,
  HISS_GAIN,
  MASTER_GAIN,
  MUTE_RAMP_SEC,
  NOISE_SECONDS,
  NOISE_SEED,
  UNMUTE_RAMP_SEC,
  buildMaster,
  buildRain,
  makeNoise,
  type RainGraph,
} from './synth.js';

export { renderSoundPreview, type PreviewSound } from './preview.js';

export type { WorkKind };

export interface VillageSound {
  tick(deltaMs: number, weather: WeatherName, phase: DayPhaseName): void;
  hearWork(
    id: string,
    kind: WorkKind,
    frame: number,
    frameCount: number,
    strike: number,
    x: number,
    y: number,
    zoom: number,
    viewWidth: number,
    viewHeight: number,
  ): void;
}

export interface VillageAudioOptions {
  /** Eco changes only how many axe and pick blows may sound at once. */
  readonly performanceLevel: () => PerformanceLevel;
  /** Start muted. The button's saved choice. Sound is on unless this is set. */
  readonly muted?: boolean;
  /** Tests pass a fake. The page uses one real `AudioContext`, created on the first gesture. */
  readonly createContext?: () => AudioContextLike;
  /** Fetches the recorded sounds. Tests pass a fake; the page uses `fetch`. */
  readonly fetchFile?: FetchFile;
  /** What the sound files' paths are relative to. Defaults to `document.baseURI`. */
  readonly assetBase?: string;
  onUnavailable?: () => void;
}

function browserAudio(): AudioContextLike {
  const Ctor = globalThis.AudioContext;
  if (!Ctor) throw new Error('Web Audio is unavailable');
  return new Ctor() as unknown as AudioContextLike;
}

export function webAudioAvailable(): boolean {
  return typeof globalThis.AudioContext === 'function';
}

/**
 * One audio context for the page, created on the first pointer or key, suspended while the
 * page is hidden. Rain is synthesised from a looping noise bed; birds and crickets are recorded
 * loops, fetched and decoded in the background once the context exists and silent until then.
 * Blows are short nodes detached when they end. Mute stops the loops and blows and ramps the
 * master gain to zero.
 */
export class VillageAudio implements VillageSound {
  private muted: boolean;
  private hidden = false;
  private failed = false;
  private ctx: AudioContextLike | undefined;
  private master: GainLike | undefined;
  private rain: RainGraph | undefined;
  private noise: ReturnType<typeof makeNoise> | undefined;
  private samples: SampleBank | undefined;
  private readonly blend = new AmbientBlend();
  private readonly random = seededRandom(0x51a7c0de);
  private readonly birds = new LoopLayer(BIRDS_LOOP, this.random);
  private readonly crickets = new LoopLayer(CRICKETS_LOOP, this.random);
  private readonly blows = new BlowVoices(this.random);
  private readonly fading: Playing[] = [];
  private readonly level: MasterLevel;
  /** Called if the context cannot be constructed. The button uses it to show muted and disabled. */
  onUnavailable: (() => void) | undefined;

  constructor(private readonly options: VillageAudioOptions) {
    this.muted = options.muted ?? false;
    this.level = new MasterLevel(this.muted ? 0 : MASTER_GAIN);
    this.onUnavailable = options.onUnavailable;
  }

  /** False when constructing an `AudioContext` threw, or the API is missing. The button then stays muted. */
  get available(): boolean {
    if (this.failed) return false;
    return this.options.createContext !== undefined || webAudioAvailable();
  }

  /** Blows whose nodes have not reached their end yet. */
  get activeEventVoices(): number {
    return this.blows.alive(this.ctx?.currentTime ?? 0);
  }

  /** First pointer or key. Browsers stay silent until then. Safe to call again. */
  unlock(): void {
    if (!this.available) return;
    if (!this.ctx) {
      try {
        this.ctx = (this.options.createContext ?? browserAudio)();
        this.build();
      } catch {
        this.failed = true;
        this.ctx = undefined;
        this.onUnavailable?.();
        return;
      }
    }
    if (this.hidden) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
  }

  /** Suspend while the page is hidden and resume when it shows, if a context exists. */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    if (!this.ctx) return;
    if (hidden) void this.ctx.suspend().catch(() => undefined);
    else void this.ctx.resume().catch(() => undefined);
  }

  /** Ramp the master to zero over 100 ms and stop the loops then, or ramp back over a second. */
  setMuted(muted: boolean): void {
    if (this.muted === muted) return;
    this.muted = muted;
    if (!this.ctx || !this.master) {
      this.level.set(muted ? 0 : MASTER_GAIN);
      return;
    }
    const now = this.ctx.currentTime;
    this.level.ramp(this.master.gain, now, muted ? 0 : MASTER_GAIN, muted ? MUTE_RAMP_SEC : UNMUTE_RAMP_SEC);
    if (!muted) return;
    for (const layer of [this.birds, this.crickets]) this.keepFading(layer.stop(now + MUTE_RAMP_SEC));
  }

  tick(deltaMs: number, weather: WeatherName, phase: DayPhaseName): void {
    this.blend.step(weather, phase, deltaMs);
    this.applyRain();
    const now = this.ctx?.currentTime ?? 0;
    this.reap(now);
    const { ctx, master, samples } = this;
    if (!this.scheduling() || !ctx || !master || !samples) return;
    const levels = this.blend.levels;
    this.keepFading(this.birds.update(ctx, master, levels.birds, samples.get(BIRDS_LOOP.file), now));
    this.keepFading(this.crickets.update(ctx, master, levels.crickets, samples.get(CRICKETS_LOOP.file), now));
  }

  hearWork(
    id: string,
    kind: WorkKind,
    frame: number,
    frameCount: number,
    strike: number,
    x: number,
    y: number,
    zoom: number,
    viewWidth: number,
    viewHeight: number,
  ): void {
    const { ctx, master: dest, noise, samples } = this;
    const output = this.scheduling() && ctx && dest && noise && samples ? { ctx, dest, noise, samples } : undefined;
    const cap = this.options.performanceLevel() === 'eco' ? EVENT_VOICES_ECO : EVENT_VOICES;
    this.blows.hear(id, kind, frame, frameCount, strike, x, y, zoom, viewWidth, viewHeight, cap, output);
  }

  private scheduling(): boolean {
    return this.available && !this.muted && !this.hidden && this.ctx?.state === 'running' && this.master !== undefined;
  }

  private build(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const { master } = buildMaster(ctx, ctx.destination, this.level.at(ctx.currentTime));
    this.master = master;
    this.noise = makeNoise(ctx, NOISE_SECONDS, NOISE_SEED);
    this.rain = buildRain(ctx, master, this.noise);
    this.rain.source.start(ctx.currentTime);
    this.applyRain();
    const fetchFile = this.options.fetchFile ?? ((url: string) => fetch(url));
    this.samples = new SampleBank(ctx, fetchFile, this.options.assetBase ?? document.baseURI);
    this.samples.load(SAMPLE_FILES);
  }

  private applyRain(): void {
    const rain = this.rain;
    if (!rain) return;
    rain.hiss.gain.value = HISS_GAIN * this.blend.levels.rain;
    rain.body.gain.value = BODY_GAIN * this.blend.levels.body;
  }

  private keepFading(item: Playing | undefined): void {
    if (item) this.fading.push(item);
  }

  private reap(now: number): void {
    this.blows.reap(now);
    let i = 0;
    while (i < this.fading.length) {
      const item = this.fading[i];
      if (item && item.endAt <= now) {
        item.release();
        const last = this.fading.pop();
        if (last && i < this.fading.length) this.fading[i] = last;
      } else {
        i += 1;
      }
    }
  }
}
