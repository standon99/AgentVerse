import type { AudioBufferLike, AudioContextLike, AudioNodeLike, Playing } from './context.js';
import { wire } from './context.js';

/** How one kind of recorded blow is played. */
export interface RecordedBlow {
  /** Share of the placement gain the blow plays at. */
  readonly gain: number;
  /** Each blow plays at a rate between these, so repeated blows do not sound copied. */
  readonly rateMin: number;
  readonly rateMax: number;
}

export const PICK_BLOW: RecordedBlow = { gain: 1.4, rateMin: 0.9, rateMax: 1.02 };
/** The hammer recording is hot: at this share its blows are about as loud as the axe and the pick. */
export const HAMMER_BLOW: RecordedBlow = { gain: 0.22, rateMin: 0.92, rateMax: 1.06 };

/**
 * Which recorded blow to play: any loaded one but `last`, chosen with `random`. -1 when none
 * is loaded; `last` again only when it is the one loaded.
 */
export function chooseBlow(blows: readonly (AudioBufferLike | undefined)[], last: number, random: () => number): number {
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

/** A rate inside the blow's `rateMin` to `rateMax`. */
export function blowRate(blow: RecordedBlow, random: () => number): number {
  return blow.rateMin + random() * (blow.rateMax - blow.rateMin);
}

/** One recorded blow: source at `rate` into a gain of the blow's share of `loud`, into the panner. */
export function playRecordedBlow(
  ctx: AudioContextLike,
  destination: AudioNodeLike,
  time: number,
  blow: RecordedBlow,
  loud: number,
  panValue: number,
  rate: number,
  sound: AudioBufferLike,
): Playing {
  const source = ctx.createBufferSource();
  source.buffer = sound;
  source.loop = false;
  source.playbackRate.value = rate;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(blow.gain * loud, time);
  const pan = ctx.createStereoPanner();
  pan.pan.setValueAtTime(panValue, time);
  source.connect(gain);
  gain.connect(pan);
  pan.connect(destination);
  source.start(time);
  return wire(time + sound.duration / rate + 0.02, [source, gain, pan]);
}
