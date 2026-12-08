/**
 * A Web Audio stand-in for the audio tests: it records what was built, started and stopped,
 * and decodes a fetched file into a silent buffer whose length the fake fetch chose.
 */
import type {
  AudioBufferLike,
  AudioContextLike,
  AudioNodeLike,
  AudioParamLike,
  BufferSourceLike,
  CompressorLike,
  FilterLike,
  GainLike,
  OscillatorLike,
  StereoPannerLike,
} from './context.js';
import type { FetchFile } from './samples.js';

export class FakeParam implements AudioParamLike {
  readonly sets: number[] = [];
  constructor(public value = 0) {}
  setValueAtTime(value: number): void {
    this.value = value;
    this.sets.push(value);
  }
  linearRampToValueAtTime(value: number): void {
    this.value = value;
    this.sets.push(value);
  }
  exponentialRampToValueAtTime(value: number): void {
    this.value = value;
    this.sets.push(value);
  }
  cancelScheduledValues(): void {}
}

export class FakeNode implements AudioNodeLike {
  readonly outputs: (AudioNodeLike | AudioParamLike)[] = [];
  connected = true;
  connect(dest: AudioNodeLike | AudioParamLike): void {
    this.outputs.push(dest);
  }
  disconnect(): void {
    this.connected = false;
  }
}

export class FakeSource extends FakeNode implements BufferSourceLike {
  buffer: AudioBufferLike | null = null;
  loop = false;
  readonly playbackRate = new FakeParam(1);
  startedAt: number | undefined;
  offset = 0;
  stoppedAt: number | undefined;
  start(when = 0, offset = 0): void {
    this.startedAt = when;
    this.offset = offset;
  }
  stop(when = 0): void {
    this.stoppedAt ??= when;
  }
}

export function silentBuffer(seconds: number, sampleRate: number): AudioBufferLike {
  const data = new Float32Array(Math.max(1, Math.round(seconds * sampleRate)));
  return { length: data.length, duration: seconds, getChannelData: () => data };
}

export class FakeContext implements AudioContextLike {
  sampleRate = 8000;
  currentTime = 0;
  state: AudioContextState = 'suspended';
  readonly destination = new FakeNode();
  readonly sources: FakeSource[] = [];
  readonly gains: (FakeNode & GainLike)[] = [];
  readonly filters: (FakeNode & FilterLike)[] = [];
  readonly panners: (FakeNode & StereoPannerLike)[] = [];
  readonly frequencies: FakeParam[] = [];
  oscStarts = 0;

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  suspend(): Promise<void> {
    this.state = 'suspended';
    return Promise.resolve();
  }
  createGain(): GainLike {
    const gain = Object.assign(new FakeNode(), { gain: new FakeParam(1) });
    this.gains.push(gain);
    return gain;
  }
  createOscillator(): OscillatorLike {
    const frequency = new FakeParam();
    this.frequencies.push(frequency);
    const ctx = this;
    return Object.assign(new FakeNode(), {
      type: 'sine' as OscillatorType,
      frequency,
      start(): void {
        ctx.oscStarts += 1;
      },
      stop(): void {},
    });
  }
  createBiquadFilter(): FilterLike {
    const filter = Object.assign(new FakeNode(), { type: 'lowpass' as BiquadFilterType, frequency: new FakeParam(), Q: new FakeParam(1) });
    this.filters.push(filter);
    return filter;
  }
  createBufferSource(): BufferSourceLike {
    const source = new FakeSource();
    this.sources.push(source);
    return source;
  }
  createBuffer(_channels: number, length: number, sampleRate: number): AudioBufferLike {
    return silentBuffer(length / sampleRate, sampleRate);
  }
  createStereoPanner(): StereoPannerLike {
    const panner = Object.assign(new FakeNode(), { pan: new FakeParam() });
    this.panners.push(panner);
    return panner;
  }
  createDynamicsCompressor(): CompressorLike {
    return Object.assign(new FakeNode(), {
      threshold: new FakeParam(),
      knee: new FakeParam(),
      ratio: new FakeParam(),
      attack: new FakeParam(),
      release: new FakeParam(),
    });
  }
  /** The fake fetch sends one byte per millisecond of sound. */
  decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike> {
    return Promise.resolve(silentBuffer(data.byteLength / 1000, this.sampleRate));
  }

  /** Sources playing a buffer this long that were started and not stopped. */
  playing(duration: number): FakeSource[] {
    return this.sources.filter((s) => s.buffer?.duration === duration && s.startedAt !== undefined && s.stoppedAt === undefined);
  }
}

/** Seconds of each recorded sound the fake fetch serves; a missing path answers 404. */
export const FAKE_DURATIONS: Readonly<Record<string, number>> = {
  'audio/birds.ogg': 30.69,
  'audio/crickets.mp3': 11.45,
  'audio/pick.1.wav': 0.71,
  'audio/pick.2.wav': 0.709,
  'audio/pick.3.wav': 0.708,
  'audio/hammer.1.ogg': 0.313,
  'audio/hammer.2.ogg': 0.232,
};

export const FAKE_BASE = 'app://village/index.html';

export function fakeFetch(durations: Readonly<Record<string, number>> = FAKE_DURATIONS): { fetchFile: FetchFile; urls: string[] } {
  const urls: string[] = [];
  const fetchFile: FetchFile = (url) => {
    urls.push(url);
    const path = new URL(url).pathname.slice(1);
    const seconds = durations[path];
    return Promise.resolve({
      ok: seconds !== undefined,
      status: seconds !== undefined ? 200 : 404,
      arrayBuffer: () => Promise.resolve(new ArrayBuffer(Math.round((seconds ?? 0) * 1000))),
    });
  };
  return { fetchFile, urls };
}

/** Lets pending fetches and decodes finish. */
export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
