import { describe, expect, it } from 'vitest';
import type { AudioBufferLike, AudioContextLike, AudioNodeLike, AudioParamLike, BufferSourceLike, CompressorLike, FilterLike, GainLike, OscillatorLike, StereoPannerLike } from './context.js';
import { VillageAudio } from './engine.js';
import { PITCH_SPREAD } from './events.js';
import { BODY_HZ, CHOP_FROM_HZ, CHOP_TO_HZ, HISS_BAND_HZ, HISS_BAND_Q, HISS_LOW_HZ } from './synth.js';

class Param implements AudioParamLike {
  value: number;
  readonly sets: number[] = [];
  constructor(value = 0) {
    this.value = value;
  }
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

class Node implements AudioNodeLike {
  connect(): void {}
  disconnect(): void {}
}

class FakeContext implements AudioContextLike {
  sampleRate = 8000;
  currentTime = 0;
  state: AudioContextState = 'suspended';
  readonly destination = new Node();
  readonly filters: FilterLike[] = [];
  readonly frequencies: Param[] = [];
  oscStarts = 0;
  bufferStarts = 0;

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  suspend(): Promise<void> {
    this.state = 'suspended';
    return Promise.resolve();
  }
  createGain(): GainLike {
    return Object.assign(new Node(), { gain: new Param() });
  }
  createOscillator(): OscillatorLike {
    const frequency = new Param();
    this.frequencies.push(frequency);
    const ctx = this;
    return Object.assign(new Node(), {
      type: 'sine' as OscillatorType,
      frequency,
      start(): void {
        ctx.oscStarts += 1;
      },
      stop(): void {},
    });
  }
  createBiquadFilter(): FilterLike {
    const filter = Object.assign(new Node(), {
      type: 'lowpass' as BiquadFilterType,
      frequency: new Param(),
      Q: new Param(),
    });
    this.filters.push(filter);
    return filter;
  }
  createBufferSource(): BufferSourceLike {
    const ctx = this;
    return Object.assign(new Node(), {
      buffer: null as AudioBufferLike | null,
      loop: false,
      start(): void {
        ctx.bufferStarts += 1;
      },
      stop(): void {},
    });
  }
  createBuffer(_channels: number, length: number): AudioBufferLike {
    const data = new Float32Array(length);
    return { length, getChannelData: () => data };
  }
  createStereoPanner(): StereoPannerLike {
    return Object.assign(new Node(), { pan: new Param() });
  }
  createDynamicsCompressor(): CompressorLike {
    return Object.assign(new Node(), {
      threshold: new Param(),
      knee: new Param(),
      ratio: new Param(),
      attack: new Param(),
      release: new Param(),
    });
  }
}

function audio(level: 'eco' | 'full' = 'full'): { audio: VillageAudio; ctx: FakeContext } {
  const ctx = new FakeContext();
  return { ctx, audio: new VillageAudio({ performanceLevel: () => level, createContext: () => ctx }) };
}

describe('village audio engine', () => {
  it('builds the rain bed once, as a band-pass into a low-pass plus a lower body', () => {
    const { audio: engine, ctx } = audio();
    engine.unlock();
    expect(ctx.state).toBe('running');
    expect(ctx.bufferStarts).toBe(1);
    const band = ctx.filters.find((filter) => filter.type === 'bandpass');
    const lows = ctx.filters.filter((filter) => filter.type === 'lowpass');
    expect(band?.frequency.value).toBe(HISS_BAND_HZ);
    expect(band?.Q.value).toBe(HISS_BAND_Q);
    expect(lows.map((filter) => filter.frequency.value).sort((a, b) => a - b)).toEqual([BODY_HZ, HISS_LOW_HZ]);
    engine.tick(2000, 'clear', 'dawn');
    ctx.currentTime = 3;
    engine.tick(500, 'clear', 'dawn');
    expect(ctx.bufferStarts).toBe(1);
  });

  it('stops scheduling birds and blows while muted', () => {
    const { audio: engine, ctx } = audio();
    engine.unlock();
    engine.tick(2000, 'clear', 'dawn');
    expect(ctx.oscStarts).toBeGreaterThan(0);
    const booked = ctx.oscStarts;
    engine.setMuted(true);
    ctx.currentTime = 8;
    engine.tick(2000, 'clear', 'dawn');
    engine.hearWork('mia', 'chop', 4, 10, 4, 100, 100, 2, 200, 200);
    expect(ctx.oscStarts).toBe(booked);
    expect(engine.activeEventVoices).toBe(0);
  });

  it('never keeps more event voices than the cap, and eco keeps three', () => {
    const full = audio('full');
    full.audio.unlock();
    for (let i = 0; i < 10; i++) full.audio.hearWork(`v${i}`, 'chop', 4, 10, 4, 100, 80, 2, 200, 160);
    expect(full.audio.activeEventVoices).toBe(6);
    const from = full.ctx.frequencies[0]?.sets[0] ?? 0;
    const to = full.ctx.frequencies[0]?.sets[1] ?? 0;
    expect(from).toBeGreaterThanOrEqual(CHOP_FROM_HZ * (1 - PITCH_SPREAD));
    expect(from).toBeLessThanOrEqual(CHOP_FROM_HZ * (1 + PITCH_SPREAD));
    expect(to).toBeGreaterThanOrEqual(CHOP_TO_HZ * (1 - PITCH_SPREAD));
    expect(to).toBeLessThanOrEqual(CHOP_TO_HZ * (1 + PITCH_SPREAD));

    const eco = audio('eco');
    eco.audio.unlock();
    for (let i = 0; i < 8; i++) eco.audio.hearWork(`e${i}`, 'mine', 4, 10, 4, 40, 40, 2, 200, 160);
    expect(eco.audio.activeEventVoices).toBe(3);
  });

  it('does not play a blow that is off screen or still on the same landing frame', () => {
    const { audio: engine } = audio();
    engine.unlock();
    engine.hearWork('off', 'chop', 4, 10, 4, -10, 40, 2, 200, 160);
    expect(engine.activeEventVoices).toBe(0);
    engine.hearWork('mia', 'chop', 4, 10, 4, 100, 80, 2, 200, 160);
    engine.hearWork('mia', 'chop', 4, 10, 4, 100, 80, 2, 200, 160);
    expect(engine.activeEventVoices).toBe(1);
  });

  it('suspends the context while the page is hidden, resumes when it shows, and books nothing meanwhile', () => {
    const { audio: engine, ctx } = audio();
    engine.unlock();
    engine.setHidden(true);
    expect(ctx.state).toBe('suspended');
    const booked = ctx.oscStarts;
    ctx.currentTime = 5;
    engine.tick(2000, 'clear', 'dawn');
    expect(ctx.oscStarts).toBe(booked);
    engine.setHidden(false);
    expect(ctx.state).toBe('running');
    engine.tick(100, 'clear', 'dawn');
    expect(ctx.oscStarts).toBeGreaterThan(booked);
  });

  it('books crickets at night and nothing but rain in a storm', () => {
    const night = audio();
    night.audio.unlock();
    night.audio.tick(2000, 'clear', 'night');
    expect(night.ctx.oscStarts).toBeGreaterThan(0);
    const storm = audio();
    storm.audio.unlock();
    storm.audio.tick(2000, 'storm', 'night');
    expect(storm.ctx.oscStarts).toBe(0);
  });

  it('starts birds soon after a fade in, not minutes later', () => {
    const { audio: engine, ctx } = audio();
    engine.unlock();
    engine.tick(16, 'clear', 'day');
    for (let step = 1; step <= 40; step++) {
      ctx.currentTime = step * 0.25;
      engine.tick(250, 'clear', 'day');
    }
    expect(ctx.oscStarts).toBeGreaterThan(2);
  });

  it('shows itself as unavailable when the context cannot be made', () => {
    let told = 0;
    const engine = new VillageAudio({
      performanceLevel: () => 'full',
      createContext: () => {
        throw new Error('no audio');
      },
      onUnavailable: () => {
        told += 1;
      },
    });
    engine.unlock();
    expect(told).toBe(1);
    expect(engine.available).toBe(false);
    engine.tick(100, 'clear', 'day');
    engine.hearWork('a', 'chop', 4, 10, 4, 10, 10, 2, 100, 100);
    expect(engine.activeEventVoices).toBe(0);
  });
});
