import type { AudioBufferLike, AudioContextLike, AudioNodeLike, Playing } from './context.js';
import { wire } from './context.js';

/** A pick blow is a recorded blow at this share of its placement gain... */
export const PICK_GAIN = 1.4;
/** ...played at a rate between these, so repeated blows do not sound copied. */
export const PICK_RATE_MIN = 0.9;
export const PICK_RATE_MAX = 1.02;

/**
 * Which recorded blow to play: any loaded one but `last`, chosen with `random`. -1 when none
 * is loaded; `last` again only when it is the one loaded.
 */
export function choosePick(blows: readonly (AudioBufferLike | undefined)[], last: number, random: () => number): number {
  let options = 0;
  for (let i = 0; i < blows.length; i++) if (blows[i] && i !== last) options += 1;
  if (options === 0) return blows[last] ? last : -1;
  let skip = Math.min(options - 1, Math.floor(random() * options));
  for (let i = 0; i < blows.length; i++) {
    if (!blows[i] || i === last) continue;
    if (skip === 0) return i;
    skip -= 1;
  }
  return -1;
}

/** A rate inside `PICK_RATE_MIN` to `PICK_RATE_MAX`. */
export function pickRate(random: () => number): number {
  return PICK_RATE_MIN + random() * (PICK_RATE_MAX - PICK_RATE_MIN);
}

/** One recorded blow: source at `rate` into a gain of `PICK_GAIN` times `loud`, into the panner. */
export function playPick(
  ctx: AudioContextLike,
  destination: AudioNodeLike,
  time: number,
  loud: number,
  panValue: number,
  rate: number,
  blow: AudioBufferLike,
): Playing {
  const source = ctx.createBufferSource();
  source.buffer = blow;
  source.loop = false;
  source.playbackRate.value = rate;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(PICK_GAIN * loud, time);
  const pan = ctx.createStereoPanner();
  pan.pan.setValueAtTime(panValue, time);
  source.connect(gain);
  gain.connect(pan);
  pan.connect(destination);
  source.start(time);
  return wire(time + blow.duration / rate + 0.02, [source, gain, pan]);
}
