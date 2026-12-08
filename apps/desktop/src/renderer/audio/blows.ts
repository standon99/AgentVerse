import type { AudioBufferLike, AudioContextLike, AudioNodeLike, Playing } from './context.js';
import {
  EVENT_VOICES,
  PITCH_SPREAD,
  blowLanded,
  claimVoice,
  eventPlacement,
  type BlowMemory,
  type VoiceSeat,
} from './events.js';
import { choosePick, pickRate, playPick } from './pick.js';
import { PICK_FILES } from './samples.js';
import { playChop } from './synth.js';

export type WorkKind = 'chop' | 'mine' | 'none';

/** Where blows play, and the recorded pick blows loaded so far. */
export interface BlowOutput {
  readonly ctx: AudioContextLike;
  readonly dest: AudioNodeLike;
  readonly noise: AudioBufferLike;
  readonly samples: { get(file: string): AudioBufferLike | undefined };
}

interface Seat extends VoiceSeat {
  stop: () => void;
  release: () => void;
}

/**
 * Axe and pick blows: one memory per villager, a few voice seats, short nodes detached when
 * they end. The axe is synthesised; the pick is one of the recorded blows, never the same one
 * twice in a row, and silent until they have loaded.
 */
export class BlowVoices {
  private readonly memories = new Map<string, BlowMemory>();
  private readonly seats: Seat[] = Array.from({ length: EVENT_VOICES }, () => ({
    gain: 0,
    endAt: 0,
    live: false,
    stop: () => undefined,
    release: () => undefined,
  }));
  private readonly picks: (AudioBufferLike | undefined)[] = PICK_FILES.map(() => undefined);
  private lastPick = -1;

  constructor(private readonly random: () => number) {}

  /** Blows whose nodes have not reached their end yet. */
  alive(now: number): number {
    let n = 0;
    for (const seat of this.seats) if (seat.live && seat.endAt > now) n += 1;
    return n;
  }

  /** Detaches the nodes of blows that have ended. */
  reap(now: number): void {
    for (const seat of this.seats) {
      if (seat.live && seat.endAt <= now) {
        seat.release();
        seat.live = false;
      }
    }
  }

  /**
   * Notes where a villager's swing is. On the frame the blow lands, and only when `output` is given
   * (sound is allowed) and the villager is on screen, plays one blow if a voice is free or quieter.
   */
  hear(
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
    cap: number,
    output: BlowOutput | undefined,
  ): void {
    let memory = this.memories.get(id);
    if (kind === 'none') {
      if (memory) memory.frame = -1;
      return;
    }
    if (!memory) {
      memory = { frame: -1 };
      this.memories.set(id, memory);
    }
    if (!blowLanded(memory, frame, frameCount, strike) || !output) return;
    const mix = eventPlacement(x, y, zoom, viewWidth, viewHeight);
    if (!mix) return;
    const { ctx, dest } = output;
    const now = ctx.currentTime;
    const index = claimVoice(this.seats, mix.gain, cap, now);
    const seat = this.seats[index];
    if (!seat) return;
    const played = kind === 'mine' ? this.pick(output, now, mix.gain, mix.pan) : this.chop(output, now, mix.gain, mix.pan);
    if (!played) return;
    if (seat.live) seat.stop();
    seat.gain = mix.gain;
    seat.endAt = played.endAt;
    seat.live = true;
    seat.stop = played.stop;
    seat.release = played.release;
  }

  private chop(output: BlowOutput, now: number, gain: number, pan: number): Playing {
    const pitch = 1 + (this.random() * 2 - 1) * PITCH_SPREAD;
    return playChop(output.ctx, output.dest, now, gain, pan, pitch, output.noise);
  }

  private pick(output: BlowOutput, now: number, gain: number, pan: number): Playing | undefined {
    for (let i = 0; i < PICK_FILES.length; i++) this.picks[i] = output.samples.get(PICK_FILES[i] ?? '');
    const choice = choosePick(this.picks, this.lastPick, this.random);
    const blow = this.picks[choice];
    if (!blow) return undefined;
    this.lastPick = choice;
    return playPick(output.ctx, output.dest, now, gain, pan, pickRate(this.random), blow);
  }
}
