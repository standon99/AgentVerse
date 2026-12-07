import type { AudioBufferLike, AudioContextLike, AudioNodeLike } from './context.js';
import {
  EVENT_VOICES,
  PITCH_SPREAD,
  blowLanded,
  claimVoice,
  eventPlacement,
  type BlowMemory,
  type VoiceSeat,
} from './events.js';
import { playChop, playMine } from './synth.js';

export type WorkKind = 'chop' | 'mine' | 'none';

interface Seat extends VoiceSeat {
  stop: () => void;
  release: () => void;
}

/** Axe and pick blows: one memory per villager, a few voice seats, short nodes detached when they end. */
export class BlowVoices {
  private readonly memories = new Map<string, BlowMemory>();
  private readonly seats: Seat[] = Array.from({ length: EVENT_VOICES }, () => ({
    gain: 0,
    endAt: 0,
    live: false,
    stop: () => undefined,
    release: () => undefined,
  }));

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
    output: { ctx: AudioContextLike; dest: AudioNodeLike; noise: AudioBufferLike } | undefined,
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
    const { ctx, dest, noise } = output;
    const now = ctx.currentTime;
    const index = claimVoice(this.seats, mix.gain, cap, now);
    const seat = this.seats[index];
    if (!seat) return;
    if (seat.live) seat.stop();
    const pitch = 1 + (this.random() * 2 - 1) * PITCH_SPREAD;
    const play = kind === 'mine' ? playMine : playChop;
    const played = play(ctx, dest, now, mix.gain, mix.pan, pitch, noise);
    seat.gain = mix.gain;
    seat.endAt = played.endAt;
    seat.live = true;
    seat.stop = played.stop;
    seat.release = played.release;
  }
}
