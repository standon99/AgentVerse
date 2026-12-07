import { seededRandom } from '../game/weather-model.js';
import type { AudioBufferLike, AudioContextLike, AudioNodeLike, BufferSourceLike, GainLike, Playing } from './context.js';
import { wire } from './context.js';
import type { Chirp, CricketBurst } from './schedule.js';

/** Master level. Ambience sits under speech; the limiter after it catches the rest. */
export const MASTER_GAIN = 0.4;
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

export const CHIRP_ATTACK_SEC = 0.008;

/** Axe: a sine falling 180 Hz to 70 Hz in 80 ms, plus a short high-passed noise click. */
export const CHOP_FROM_HZ = 180;
export const CHOP_TO_HZ = 70;
export const CHOP_SEC = 0.08;
export const CHOP_THUMP_GAIN = 0.8;
export const CHOP_CLICK_GAIN = 0.3;
export const CHOP_CLICK_HZ = 1800;

/** Pick: three inharmonic partials between 1.8 and 4 kHz, gone in 150 ms, plus a tiny click. */
export const MINE_PARTIALS = [1840, 2730, 3970] as const;
export const MINE_GAINS = [0.45, 0.3, 0.19] as const;
export const MINE_SEC = 0.15;
export const MINE_CLICK_GAIN = 0.22;
export const MINE_CLICK_HZ = 3400;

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

/** One bird chirp: a sine swept between two pitches, fast attack, gone before 120 ms. */
export function playChirp(ctx: AudioContextLike, destination: AudioNodeLike, chirp: Chirp): Playing {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  const gain = ctx.createGain();
  const pan = ctx.createStereoPanner();
  const start = chirp.time;
  const end = start + Math.max(0.02, chirp.duration);
  const attack = Math.min(CHIRP_ATTACK_SEC, chirp.duration * 0.35);
  const fromHz = Math.max(1, chirp.fromHz);
  const toHz = Math.abs(chirp.toHz - fromHz) < 1 ? fromHz + 20 : Math.max(1, chirp.toHz);
  osc.frequency.setValueAtTime(fromHz, start);
  osc.frequency.exponentialRampToValueAtTime(toHz, end);
  gain.gain.setValueAtTime(SILENT, start);
  gain.gain.linearRampToValueAtTime(Math.max(SILENT, chirp.gain), start + attack);
  gain.gain.exponentialRampToValueAtTime(SILENT, end);
  pan.pan.setValueAtTime(chirp.pan, start);
  osc.connect(gain);
  gain.connect(pan);
  pan.connect(destination);
  osc.start(start);
  osc.stop(end + 0.02);
  return wire(end + 0.02, [osc, gain, pan]);
}

/**
 * One cricket burst: a sine near 4 to 5 kHz, its amplitude pulsed at 30 to 50 Hz
 * for half a second. The pulse oscillator drives the amplitude gain directly.
 */
export function playCricket(ctx: AudioContextLike, destination: AudioNodeLike, burst: CricketBurst): Playing {
  const start = burst.time;
  const end = start + burst.duration;
  const carrier = ctx.createOscillator();
  carrier.type = 'sine';
  carrier.frequency.setValueAtTime(Math.max(1, burst.freqHz), start);
  const pulse = ctx.createOscillator();
  pulse.type = 'sine';
  pulse.frequency.setValueAtTime(burst.pulseHz, start);
  const depth = ctx.createGain();
  depth.gain.setValueAtTime(0.45, start);
  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.55, start);
  const env = ctx.createGain();
  const pan = ctx.createStereoPanner();
  env.gain.setValueAtTime(SILENT, start);
  env.gain.linearRampToValueAtTime(Math.max(SILENT, burst.gain), start + 0.02);
  env.gain.setValueAtTime(Math.max(SILENT, burst.gain), Math.max(start + 0.02, end - 0.04));
  env.gain.exponentialRampToValueAtTime(SILENT, end);
  pan.pan.setValueAtTime(burst.pan, start);
  pulse.connect(depth);
  depth.connect(amp.gain);
  carrier.connect(amp);
  amp.connect(env);
  env.connect(pan);
  pan.connect(destination);
  carrier.start(start);
  pulse.start(start);
  carrier.stop(end + 0.02);
  pulse.stop(end + 0.02);
  return wire(end + 0.02, [carrier, pulse, depth, amp, env, pan]);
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

export function playMine(
  ctx: AudioContextLike,
  destination: AudioNodeLike,
  time: number,
  loud: number,
  panValue: number,
  pitch: number,
  noise: AudioBufferLike,
): Playing {
  const end = time + MINE_SEC;
  const pan = ctx.createStereoPanner();
  pan.pan.setValueAtTime(panValue, time);
  pan.connect(destination);
  const nodes: { disconnect(): void; stop?(when?: number): void }[] = [pan];
  for (let i = 0; i < MINE_PARTIALS.length; i++) {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(Math.max(1, (MINE_PARTIALS[i] ?? 1800) * pitch), time);
    const gain = ctx.createGain();
    const peak = Math.max(SILENT, (MINE_GAINS[i] ?? 0.02) * loud);
    gain.gain.setValueAtTime(SILENT, time);
    gain.gain.linearRampToValueAtTime(peak, time + 0.003);
    gain.gain.exponentialRampToValueAtTime(SILENT, end);
    osc.connect(gain);
    gain.connect(pan);
    osc.start(time);
    osc.stop(end + 0.02);
    nodes.push(osc, gain);
  }
  const click = ctx.createBufferSource();
  click.buffer = noise;
  click.loop = false;
  const clickFilter = ctx.createBiquadFilter();
  clickFilter.type = 'bandpass';
  clickFilter.frequency.setValueAtTime(MINE_CLICK_HZ, time);
  clickFilter.Q.setValueAtTime(1.4, time);
  const clickGain = ctx.createGain();
  clickGain.gain.setValueAtTime(Math.max(SILENT, MINE_CLICK_GAIN * loud), time);
  clickGain.gain.exponentialRampToValueAtTime(SILENT, time + 0.012);
  click.connect(clickFilter);
  clickFilter.connect(clickGain);
  clickGain.connect(pan);
  click.start(time, 0.05, 0.02);
  click.stop(end);
  nodes.push(click, clickFilter, clickGain);
  return wire(end + 0.02, nodes);
}
