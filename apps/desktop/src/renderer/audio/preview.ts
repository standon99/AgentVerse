import { seededRandom } from '../game/weather-model.js';
import type { AudioContextLike } from './context.js';
import {
  BIRD_VOICES,
  CRICKET_VOICES,
  LOOKAHEAD_SEC,
  blankBurst,
  blankChirp,
  freshBirdPlan,
  freshCricketPlan,
  planBirds,
  planCrickets,
} from './schedule.js';
import { BODY_GAIN, HISS_GAIN, MASTER_GAIN, NOISE_SECONDS, NOISE_SEED, buildMaster, buildRain, makeNoise, playChirp, playChop, playCricket, playMine } from './synth.js';

export type PreviewSound = 'rain' | 'storm' | 'birds' | 'crickets' | 'chop' | 'mine';

/**
 * Renders one sound into an `OfflineAudioContext` and resolves to the buffer.
 * The same builders the live engine uses, at the master level, so a measurement
 * matches playback. `chop` and `mine` are the nominal pitch, centred.
 */
export function renderSoundPreview(name: PreviewSound, seconds: number, sampleRate: number): Promise<AudioBuffer> {
  if (typeof OfflineAudioContext !== 'function') return Promise.reject(new Error('Web Audio is unavailable'));
  const rate = sampleRate > 0 ? sampleRate : 44100;
  const length = Math.max(1, Math.ceil((seconds > 0 ? seconds : 0) * rate));
  const offline = new OfflineAudioContext(2, length, rate);
  const ctx = offline as unknown as AudioContextLike;
  const { master } = buildMaster(ctx, ctx.destination, MASTER_GAIN);
  const noise = makeNoise(ctx, NOISE_SECONDS, NOISE_SEED);
  const span = length / rate;
  if (name === 'rain' || name === 'storm') {
    const rain = buildRain(ctx, master, noise);
    const level = name === 'storm' ? 1 : 0.62;
    const body = name === 'storm' ? 1 : 0.3;
    rain.hiss.gain.value = HISS_GAIN * level;
    rain.body.gain.value = BODY_GAIN * body;
    rain.source.start(0);
  } else if (name === 'birds' || name === 'crickets') {
    const random = seededRandom(name === 'birds' ? 0xb12d : 0xc1ca);
    const chirps = Array.from({ length: 32 }, blankChirp);
    const bursts = Array.from({ length: 8 }, blankBurst);
    const birds = freshBirdPlan();
    const crickets = freshCricketPlan();
    for (let from = 0; from < span; from += LOOKAHEAD_SEC) {
      const until = Math.min(span, from + LOOKAHEAD_SEC);
      if (name === 'birds') {
        const n = planBirds(birds, random, from, until, BIRD_VOICES, 1.75, 0.8, chirps);
        for (let i = 0; i < n; i++) {
          const chirp = chirps[i];
          if (chirp) playChirp(ctx, master, chirp);
        }
      } else {
        const n = planCrickets(crickets, random, from, until, CRICKET_VOICES, 0.82, bursts);
        for (let i = 0; i < n; i++) {
          const burst = bursts[i];
          if (burst) playCricket(ctx, master, burst);
        }
      }
    }
  } else if (name === 'chop') {
    playChop(ctx, master, 0.02, 1, 0, 1, noise);
  } else {
    playMine(ctx, master, 0.02, 1, 0, 1, noise);
  }
  return offline.startRendering();
}
