import { ambientTarget, emptyAmbient } from './ambience.js';
import type { AudioBufferLike, AudioContextLike } from './context.js';
import { BIRDS_LOOP, CRICKETS_LOOP, startLoop } from './loops.js';
import { HAMMER_BLOW, PICK_BLOW, playRecordedBlow } from './recorded-blow.js';
import { HAMMER_FILES, PICK_FILES, SampleBank } from './samples.js';
import { BODY_GAIN, HISS_GAIN, MASTER_GAIN, NOISE_SECONDS, NOISE_SEED, buildMaster, buildRain, makeNoise, playChop } from './synth.js';

/** One hammer swing: nine frames of 90 ms in the `tool_hammer` animation. */
const HAMMER_SWING_SECONDS = (9 * 90) / 1000;
/** The first blow's time in a preview, so its start is not cut off. */
const FIRST_BLOW_AT = 0.02;

export type PreviewSound = 'rain' | 'storm' | 'birds' | 'crickets' | 'chop' | 'mine' | 'build';

/**
 * Renders one sound into an `OfflineAudioContext` and resolves to the buffer. The same
 * builders the live engine uses, at the master level, so a measurement matches playback.
 * Birds are at their loudest level (clear dawn) and crickets at night's, from the start of
 * the recording; `chop` is the nominal pitch and `mine` the first recorded blow at rate 1,
 * both centred, and `build` the two hammer blows in turn, one per swing at the animation's real
 * rate. The recorded sounds are fetched and decoded here, from the page's own folder.
 */
export async function renderSoundPreview(name: PreviewSound, seconds: number, sampleRate: number): Promise<AudioBuffer> {
  if (typeof OfflineAudioContext !== 'function') throw new Error('Web Audio is unavailable');
  const rate = sampleRate > 0 ? sampleRate : 44100;
  const length = Math.max(1, Math.ceil((seconds > 0 ? seconds : 0) * rate));
  const offline = new OfflineAudioContext(2, length, rate);
  const ctx = offline as unknown as AudioContextLike;
  const { master } = buildMaster(ctx, ctx.destination, MASTER_GAIN);
  if (name === 'rain' || name === 'storm') {
    const rain = buildRain(ctx, master, makeNoise(ctx, NOISE_SECONDS, NOISE_SEED));
    const level = name === 'storm' ? 1 : 0.62;
    const body = name === 'storm' ? 1 : 0.3;
    rain.hiss.gain.value = HISS_GAIN * level;
    rain.body.gain.value = BODY_GAIN * body;
    rain.source.start(0);
  } else if (name === 'chop') {
    playChop(ctx, master, 0.02, 1, 0, 1, makeNoise(ctx, NOISE_SECONDS, NOISE_SEED));
  } else if (name === 'build') {
    const bank = new SampleBank(ctx, (url) => fetch(url), document.baseURI);
    const blows = await Promise.all(HAMMER_FILES.map((file) => loadedSound(bank, file)));
    for (let at = FIRST_BLOW_AT, i = 0; at < seconds; at += HAMMER_SWING_SECONDS, i++) {
      const blow = blows[i % blows.length];
      if (blow) playRecordedBlow(ctx, master, at, HAMMER_BLOW, 1, 0, 1, blow);
    }
  } else {
    const loop = name === 'birds' ? BIRDS_LOOP : name === 'crickets' ? CRICKETS_LOOP : undefined;
    const file = loop?.file ?? PICK_FILES[0];
    const buffer = await loadedSound(new SampleBank(ctx, (url) => fetch(url), document.baseURI), file);
    if (loop) {
      const levels = ambientTarget('clear', name === 'birds' ? 'dawn' : 'night', emptyAmbient());
      startLoop(ctx, master, loop, buffer, 0, 0, name === 'birds' ? levels.birds : levels.crickets);
    } else {
      playRecordedBlow(ctx, master, FIRST_BLOW_AT, PICK_BLOW, 1, 0, 1, buffer);
    }
  }
  return offline.startRendering();
}

async function loadedSound(bank: SampleBank, file: string): Promise<AudioBufferLike> {
  const buffer = await bank.loaded(file);
  if (!buffer) throw new Error(`Could not load the sound ${file}`);
  return buffer;
}
