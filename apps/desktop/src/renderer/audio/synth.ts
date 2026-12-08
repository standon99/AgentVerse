import { seededRandom } from '../game/weather-model.js';
import type { AudioBufferLike, AudioContextLike, AudioNodeLike, BufferSourceLike, GainLike, Playing } from './context.js';
import { wire } from './context.js';

/** Master level. Ambience sits under speech; the limiter after it catches the rest. */
export const MASTER_GAIN = 0.26;
export const MUTE_RAMP_SEC = 0.1;
export const UNMUTE_RAMP_SEC = 1;

/** Limiter threshold just under 0.8 linear (20 log10 0.8 ≈ -1.94 dB), so summed peaks stay under 0.8. */
export const LIMITER_THRESHOLD_DB = -1.9;
export const LIMITER_RATIO = 20;

/** One shared noise bed. Two seconds, looped, from a fixed seed so a preview measures the same hiss. */
export const NOISE_SECONDS = 2;
export const NOISE_SEED = 0xa11ce;

/**
 * Rain hiss: band-pass centred on the geometric middle of 1 to 6 kHz
 * (√(1000×6000) ≈ 2450), Q 0.5 so the pass spreads across that range, then a
 * gentle low-pass at 6 kHz. The body is a faint low-pass under it.
 */
export const HISS_GAIN = 0.5;
export const HISS_BAND_HZ = 2450;
export const HISS_BAND_Q = 0.5;
export const HISS_LOW_HZ = 6000;
export const HISS_LOW_Q = 0.7;
export const BODY_GAIN = 0.14;
export const BODY_HZ = 400;
export const BODY_Q = 0.7;

/** Axe: a sine falling 180 Hz to 70 Hz in 80 ms, plus a short high-passed noise click. */
export const CHOP_FROM_HZ = 180;
export const CHOP_TO_HZ = 70;
export const CHOP_SEC = 0.08;
export const CHOP_THUMP_GAIN = 0.8;
export const CHOP_CLICK_GAIN = 0.3;
export const CHOP_CLICK_HZ = 1800;

const SILENT = 0.0001;

export function makeNoise(ctx: AudioContextLike, seconds: number, seed: number): AudioBufferLike {
  const length = Math.max(1, Math.ceil(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  const random = seededRandom(seed);
  for (let i = 0; i < data.length; i++) data[i] = random() * 2 - 1;
  return buffer;
}

export interface MasterGraph {
  master: GainLike;
}

export function buildMaster(ctx: AudioContextLike, destination: AudioNodeLike, level: number): MasterGraph {
  const master = ctx.createGain();
  master.gain.value = level;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = LIMITER_THRESHOLD_DB;
  limiter.knee.value = 0;
  limiter.ratio.value = LIMITER_RATIO;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.12;
  master.connect(limiter);
  limiter.connect(destination);
  return { master };
}

export interface RainGraph {
  source: BufferSourceLike;
  hiss: GainLike;
  body: GainLike;
}

/** Long-lived rain: one looping noise source into a hiss chain and a body chain. Gains start at 0. */
export function buildRain(ctx: AudioContextLike, destination: AudioNodeLike, noise: AudioBufferLike): RainGraph {
  const source = ctx.createBufferSource();
  source.buffer = noise;
  source.loop = true;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass';
  band.frequency.value = HISS_BAND_HZ;
  band.Q.value = HISS_BAND_Q;
  const low = ctx.createBiquadFilter();
  low.type = 'lowpass';
  low.frequency.value = HISS_LOW_HZ;
  low.Q.value = HISS_LOW_Q;
  const hiss = ctx.createGain();
  hiss.gain.value = 0;
  const bodyFilter = ctx.createBiquadFilter();
  bodyFilter.type = 'lowpass';
  bodyFilter.frequency.value = BODY_HZ;
  bodyFilter.Q.value = BODY_Q;
  const body = ctx.createGain();
  body.gain.value = 0;
  source.connect(band);
  band.connect(low);
  low.connect(hiss);
  hiss.connect(destination);
  source.connect(bodyFilter);
  bodyFilter.connect(body);
  body.connect(destination);
  return { source, hiss, body };
}

/** `loud` is the placement gain (centre of the view at the reference zoom is 1). `pitch` is near 1. */
export function playChop(
  ctx: AudioContextLike,
  destination: AudioNodeLike,
  time: number,
  loud: number,
  panValue: number,
  pitch: number,
  noise: AudioBufferLike,
): Playing {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(CHOP_FROM_HZ * pitch, time);
  osc.frequency.exponentialRampToValueAtTime(Math.max(1, CHOP_TO_HZ * pitch), time + CHOP_SEC);
  const thump = ctx.createGain();
  thump.gain.setValueAtTime(SILENT, time);
  thump.gain.linearRampToValueAtTime(Math.max(SILENT, CHOP_THUMP_GAIN * loud), time + 0.004);
  thump.gain.exponentialRampToValueAtTime(SILENT, time + CHOP_SEC + 0.01);
  const click = ctx.createBufferSource();
  click.buffer = noise;
  click.loop = false;
  const clickFilter = ctx.createBiquadFilter();
  clickFilter.type = 'highpass';
  clickFilter.frequency.setValueAtTime(CHOP_CLICK_HZ, time);
  clickFilter.Q.setValueAtTime(0.7, time);
  const clickGain = ctx.createGain();
  clickGain.gain.setValueAtTime(Math.max(SILENT, CHOP_CLICK_GAIN * loud), time);
  clickGain.gain.exponentialRampToValueAtTime(SILENT, time + 0.02);
  const pan = ctx.createStereoPanner();
  pan.pan.setValueAtTime(panValue, time);
  osc.connect(thump);
  thump.connect(pan);
  click.connect(clickFilter);
  clickFilter.connect(clickGain);
  clickGain.connect(pan);
  pan.connect(destination);
  const end = time + CHOP_SEC + 0.02;
  osc.start(time);
  osc.stop(end);
  click.start(time, 0, 0.03);
  click.stop(end);
  return wire(end, [osc, thump, click, clickFilter, clickGain, pan]);
}
