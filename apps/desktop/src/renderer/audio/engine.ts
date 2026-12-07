import type { DayPhaseName, WeatherName } from '@agentverse/protocol';
import { seededRandom } from '../game/weather-model.js';
import type { PerformanceLevel } from '../game/performance.js';
import { AmbientBlend } from './ambience.js';
import { BlowVoices, type WorkKind } from './blows.js';
import { MasterLevel } from './master-level.js';
import type { AudioContextLike, GainLike, Playing } from './context.js';
import {
  BIRD_VOICES,
  BIRD_VOICES_ECO,
  CRICKET_VOICES,
  CRICKET_VOICES_ECO,
  LOOKAHEAD_SEC,
  blankBurst,
  blankChirp,
  freshBirdPlan,
  freshCricketPlan,
  planBirds,
  planCrickets,
  type Chirp,
  type CricketBurst,
} from './schedule.js';
import {
  EVENT_VOICES,
  EVENT_VOICES_ECO,
} from './events.js';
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
  playChirp,
  playChop,
  playCricket,
  playMine,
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
  readonly performanceLevel: () => PerformanceLevel;
  /** Start muted. The button's saved choice. Sound is on unless this is set. */
  readonly muted?: boolean;
  /** Tests pass a fake. The page uses one real `AudioContext`, created on the first gesture. */
  readonly createContext?: () => AudioContextLike;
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
 * One audio context for the page, created on the first pointer or key, suspended
 * while the page is hidden. Ambience is a handful of long-lived nodes. Chirps,
 * cricket bursts and blows are short nodes detached when they end. Mute stops
 * scheduling and ramps the master gain to zero.
 */
export class VillageAudio implements VillageSound {
  private muted: boolean;
  private hidden = false;
  private failed = false;
  private ctx: AudioContextLike | undefined;
  private master: GainLike | undefined;
  private rain: RainGraph | undefined;
  private noise: ReturnType<typeof makeNoise> | undefined;
  private readonly blend = new AmbientBlend();
  private readonly random = seededRandom(0x51a7c0de);
  private readonly birdPlan = freshBirdPlan();
  private readonly cricketPlan = freshCricketPlan();
  private readonly chirps: Chirp[] = Array.from({ length: 32 }, blankChirp);
  private readonly bursts: CricketBurst[] = Array.from({ length: 8 }, blankBurst);
  private readonly blows = new BlowVoices(this.random);
  private readonly fading: Playing[] = [];
  /** Audio time up to which birds and crickets are already booked. */
  private horizon = 0;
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

  /** Ramp the master to zero over 100 ms, or back over a second. Scheduling stops while muted. */
  setMuted(muted: boolean): void {
    if (this.muted === muted) return;
    this.muted = muted;
    this.birdPlan.primed = false;
    this.cricketPlan.primed = false;
    this.horizon = 0;
    if (!this.ctx || !this.master) {
      this.level.set(muted ? 0 : MASTER_GAIN);
      return;
    }
    this.level.ramp(this.master.gain, this.ctx.currentTime, muted ? 0 : MASTER_GAIN, muted ? MUTE_RAMP_SEC : UNMUTE_RAMP_SEC);
  }

  tick(deltaMs: number, weather: WeatherName, phase: DayPhaseName): void {
    this.blend.step(weather, phase, deltaMs);
    this.applyRain();
    const now = this.ctx?.currentTime ?? 0;
    this.reap(now);
    if (!this.scheduling()) {
      this.birdPlan.primed = false;
      this.cricketPlan.primed = false;
      return;
    }
    const ctx = this.ctx;
    const dest = this.master;
    if (!ctx || !dest) return;
    if (this.horizon < now) this.horizon = now;
    const until = now + LOOKAHEAD_SEC;
    if (until <= this.horizon) return;
    const from = this.horizon;
    this.horizon = until;
    const levels = this.blend.levels;
    const eco = this.options.performanceLevel() === 'eco';
    if (levels.birds > 0 && levels.birdPace > 0) {
      const n = planBirds(
        this.birdPlan,
        this.random,
        from,
        until,
        eco ? BIRD_VOICES_ECO : BIRD_VOICES,
        // Fading in, the pace is near zero; a gap divided by it would be minutes long.
        Math.max(1, levels.birdPace),
        levels.birds,
        this.chirps,
      );
      for (let i = 0; i < n; i++) {
        const chirp = this.chirps[i];
        if (chirp) this.fading.push(playChirp(ctx, dest, chirp));
      }
    } else {
      this.birdPlan.primed = false;
    }
    if (levels.crickets > 0) {
      const n = planCrickets(
        this.cricketPlan,
        this.random,
        from,
        until,
        eco ? CRICKET_VOICES_ECO : CRICKET_VOICES,
        levels.crickets,
        this.bursts,
      );
      for (let i = 0; i < n; i++) {
        const burst = this.bursts[i];
        if (burst) this.fading.push(playCricket(ctx, dest, burst));
      }
    } else {
      this.cricketPlan.primed = false;
    }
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
    const ctx = this.ctx;
    const dest = this.master;
    const noise = this.noise;
    const output = this.scheduling() && ctx && dest && noise ? { ctx, dest, noise } : undefined;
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
  }

  private applyRain(): void {
    const rain = this.rain;
    if (!rain) return;
    rain.hiss.gain.value = HISS_GAIN * this.blend.levels.rain;
    rain.body.gain.value = BODY_GAIN * this.blend.levels.body;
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
