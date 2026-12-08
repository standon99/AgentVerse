import type { AudioBufferLike, AudioContextLike, AudioNodeLike, BufferSourceLike, GainLike, Playing } from './context.js';
import { wire } from './context.js';
import { BIRDS_FILE, CRICKETS_FILE } from './samples.js';

/** One recorded ambient loop and how it is played. */
export interface LoopSound {
  readonly file: string;
  readonly lowpassHz: number;
  readonly lowpassQ: number;
  readonly playbackRate: number;
  /** Layer gain when the ambient level is 1; the weather and time of day scale it. */
  readonly fullGain: number;
}

/** Slowed a little and with the top taken off, so the garden sits back rather than shrills. */
export const BIRDS_LOOP: LoopSound = { file: BIRDS_FILE, lowpassHz: 5500, lowpassQ: 0.7, playbackRate: 0.92, fullGain: 0.5 };
export const CRICKETS_LOOP: LoopSound = { file: CRICKETS_FILE, lowpassHz: 5000, lowpassQ: 0.7, playbackRate: 0.85, fullGain: 0.6 };

/** A loop silent for longer than this is stopped, and a new one started when it is heard again. */
export const LOOP_IDLE_SEC = 3;

export interface LoopGraph {
  readonly source: BufferSourceLike;
  readonly gain: GainLike;
  readonly nodes: readonly AudioNodeLike[];
}

/** A looping source at the sound's rate, into a low-pass, into the layer gain, started `offset` seconds into the recording. */
export function startLoop(
  ctx: AudioContextLike,
  destination: AudioNodeLike,
  sound: LoopSound,
  buffer: AudioBufferLike,
  when: number,
  offset: number,
  level: number,
): LoopGraph {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.playbackRate.value = sound.playbackRate;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = sound.lowpassHz;
  filter.Q.value = sound.lowpassQ;
  const gain = ctx.createGain();
  gain.gain.value = sound.fullGain * level;
  source.connect(filter);
  filter.connect(gain);
  gain.connect(destination);
  source.start(when, offset);
  return { source, gain, nodes: [source, filter, gain] };
}

/**
 * One ambient loop following its level from the ambient blend: started (at a random point in
 * the recording) once it is heard and its sound is loaded, and stopped after `LOOP_IDLE_SEC`
 * of silence, so no source runs at zero gain all day.
 */
export class LoopLayer {
  private graph: LoopGraph | undefined;
  private heardAt = 0;

  constructor(
    readonly sound: LoopSound,
    private readonly random: () => number,
  ) {}

  /** Sets the layer gain for `level`. Returns the nodes of a loop it stopped, for the caller to detach. */
  update(ctx: AudioContextLike, destination: AudioNodeLike, level: number, buffer: AudioBufferLike | undefined, now: number): Playing | undefined {
    if (level > 0) {
      this.heardAt = now;
      if (this.graph) this.graph.gain.gain.value = this.sound.fullGain * level;
      else if (buffer) this.graph = startLoop(ctx, destination, this.sound, buffer, now, this.random() * buffer.duration, level);
      return undefined;
    }
    if (!this.graph) return undefined;
    this.graph.gain.gain.value = 0;
    return now - this.heardAt > LOOP_IDLE_SEC ? this.stop(now) : undefined;
  }

  /** Stops the loop at `when`. Returns its nodes, to be detached once that time has passed. */
  stop(when: number): Playing | undefined {
    const graph = this.graph;
    if (!graph) return undefined;
    this.graph = undefined;
    graph.source.stop(when);
    return wire(when, graph.nodes);
  }
}
