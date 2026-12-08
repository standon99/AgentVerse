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
import { HAMMER_BLOW, PICK_BLOW, blowRate, chooseBlow, playRecordedBlow, type RecordedBlow } from './recorded-blow.js';
import { HAMMER_FILES, PICK_FILES } from './samples.js';
import { playChop } from './synth.js';

export type WorkKind = 'chop' | 'mine' | 'build' | 'none';

/** Where blows play, and the recorded pick and hammer blows loaded so far. */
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

/** One kind of recorded blow: its files, how it plays, the buffers loaded so far and the one played last. */
interface Recording {
  readonly files: readonly string[];
  readonly blow: RecordedBlow;
  readonly loaded: (AudioBufferLike | undefined)[];
  last: number;
}

const recording = (files: readonly string[], blow: RecordedBlow): Recording => ({
  files,
  blow,
  loaded: files.map(() => undefined),
  last: -1,
});

/**
 * Axe, pick and hammer blows: one memory per villager, a few voice seats, short nodes detached
 * when they end. The axe is synthesised; the pick and hammer are each one of their recorded
 * blows, never the same one twice in a row, and silent until they have loaded.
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
  private readonly picks = recording(PICK_FILES, PICK_BLOW);
  private readonly hammers = recording(HAMMER_FILES, HAMMER_BLOW);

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
    const played =
      kind === 'mine'
        ? this.recorded(this.picks, output, now, mix.gain, mix.pan)
        : kind === 'build'
          ? this.recorded(this.hammers, output, now, mix.gain, mix.pan)
          : this.chop(output, now, mix.gain, mix.pan);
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

  private recorded(kind: Recording, output: BlowOutput, now: number, gain: number, pan: number): Playing | undefined {
    for (let i = 0; i < kind.files.length; i++) kind.loaded[i] = output.samples.get(kind.files[i] ?? '');
    const choice = chooseBlow(kind.loaded, kind.last, this.random);
    const sound = kind.loaded[choice];
    if (!sound) return undefined;
    kind.last = choice;
    return playRecordedBlow(output.ctx, output.dest, now, kind.blow, gain, pan, blowRate(kind.blow, this.random), sound);
  }
}
