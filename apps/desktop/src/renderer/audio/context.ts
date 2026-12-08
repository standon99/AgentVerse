/**
 * The slice of Web Audio the village sounds use. A real `AudioContext` or
 * `OfflineAudioContext` satisfies it, and tests pass a fake. Keeping the surface
 * this small is what lets one builder render live and offline.
 */

export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, time: number): void;
  linearRampToValueAtTime(value: number, time: number): void;
  exponentialRampToValueAtTime(value: number, time: number): void;
  cancelScheduledValues(time: number): void;
}

export interface AudioNodeLike {
  connect(dest: AudioNodeLike | AudioParamLike): void;
  disconnect(): void;
}

export interface GainLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface OscillatorLike extends AudioNodeLike {
  type: OscillatorType;
  readonly frequency: AudioParamLike;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface FilterLike extends AudioNodeLike {
  type: BiquadFilterType;
  readonly frequency: AudioParamLike;
  readonly Q: AudioParamLike;
}

export interface BufferSourceLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  loop: boolean;
  readonly playbackRate: AudioParamLike;
  start(when?: number, offset?: number, duration?: number): void;
  stop(when?: number): void;
}

export interface StereoPannerLike extends AudioNodeLike {
  readonly pan: AudioParamLike;
}

export interface CompressorLike extends AudioNodeLike {
  readonly threshold: AudioParamLike;
  readonly knee: AudioParamLike;
  readonly ratio: AudioParamLike;
  readonly attack: AudioParamLike;
  readonly release: AudioParamLike;
}

export interface AudioBufferLike {
  readonly length: number;
  /** Seconds. */
  readonly duration: number;
  getChannelData(channel: number): Float32Array;
}

export interface AudioContextLike {
  readonly sampleRate: number;
  readonly currentTime: number;
  readonly state: AudioContextState;
  readonly destination: AudioNodeLike;
  createGain(): GainLike;
  createOscillator(): OscillatorLike;
  createBiquadFilter(): FilterLike;
  createBufferSource(): BufferSourceLike;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike;
  createStereoPanner(): StereoPannerLike;
  createDynamicsCompressor(): CompressorLike;
  decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike>;
  resume(): Promise<void>;
  suspend(): Promise<void>;
}

/** Nodes a one-shot can silence early (`stop`) or simply detach when its time is up (`release`). */
export interface Playing {
  readonly endAt: number;
  stop(): void;
  release(): void;
}

export function wire(endAt: number, nodes: readonly { disconnect(): void; stop?(when?: number): void }[]): Playing {
  let done = false;
  const drop = (early: boolean): void => {
    if (done) return;
    done = true;
    for (const node of nodes) {
      if (early && node.stop) {
        try {
          node.stop();
        } catch {
          // Already stopped by its own scheduled stop.
        }
      }
      node.disconnect();
    }
  };
  return { endAt, stop: () => drop(true), release: () => drop(false) };
}
