import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GainLike } from './context.js';
import { VillageAudio } from './engine.js';
import { PITCH_SPREAD } from './events.js';
import { FAKE_BASE, FAKE_DURATIONS, FakeContext, fakeFetch, settle, type FakeNode, type FakeSource } from './fake-context.js';
import { BODY_HZ, CHOP_FROM_HZ, CHOP_TO_HZ, HISS_BAND_HZ, HISS_BAND_Q, HISS_LOW_HZ } from './synth.js';

const BIRDS = 30.72;
const CRICKETS = 11.45;
const PICKS = [0.71, 0.709, 0.708];
const HAMMERS = [0.313, 0.232];
const NOISE = 2;

function audio(level: 'eco' | 'full' = 'full', durations = FAKE_DURATIONS) {
  const ctx = new FakeContext();
  const { fetchFile, urls } = fakeFetch(durations);
  const engine = new VillageAudio({ performanceLevel: () => level, createContext: () => ctx, fetchFile, assetBase: FAKE_BASE });
  return { audio: engine, ctx, urls };
}

/** Unlocked, with every recording loaded. */
async function ready(level: 'eco' | 'full' = 'full', durations = FAKE_DURATIONS) {
  const made = audio(level, durations);
  made.audio.unlock();
  await settle();
  return made;
}

/** The low-pass and the layer gain a loop's source feeds. */
function chain(source: FakeSource | undefined): { filter: FakeNode & { frequency: { value: number } }; gain: number } {
  const filter = source?.outputs[0] as FakeNode & { frequency: { value: number } };
  return { filter, gain: (filter.outputs[0] as GainLike).gain.value };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('village audio engine', () => {
  it('builds the rain bed once, as a band-pass into a low-pass plus a lower body', async () => {
    const { audio: engine, ctx } = await ready();
    expect(ctx.state).toBe('running');
    expect(ctx.playing(NOISE)).toHaveLength(1);
    const band = ctx.filters.find((filter) => filter.type === 'bandpass');
    const lows = ctx.filters.filter((filter) => filter.type === 'lowpass');
    expect(band?.frequency.value).toBe(HISS_BAND_HZ);
    expect(band?.Q.value).toBe(HISS_BAND_Q);
    expect(lows.map((filter) => filter.frequency.value).sort((a, b) => a - b)).toEqual([BODY_HZ, HISS_LOW_HZ]);
    engine.tick(2000, 'storm', 'day');
    ctx.currentTime = 3;
    engine.tick(500, 'storm', 'day');
    expect(ctx.sources.filter((source) => source.buffer?.duration === NOISE)).toHaveLength(1);
  });

  it('fetches the seven recordings once, only after the context exists', () => {
    const { audio: engine, urls } = audio();
    engine.tick(100, 'clear', 'day');
    expect(urls).toHaveLength(0);
    engine.unlock();
    engine.unlock();
    expect(urls).toEqual(['birds.mp3', 'crickets.mp3', 'pick.1.wav', 'pick.2.wav', 'pick.3.wav', 'hammer.1.wav', 'hammer.2.wav'].map((f) => `app://village/audio/${f}`));
  });

  it('loops birds at dawn and day under a clear or cloudy sky, at 0.5 times the ambient level', async () => {
    const dawn = await ready();
    dawn.audio.tick(2000, 'clear', 'dawn');
    const [birds] = dawn.ctx.playing(BIRDS);
    expect(birds?.loop).toBe(true);
    expect(birds?.playbackRate.value).toBe(0.92);
    expect(chain(birds).filter.frequency.value).toBe(5500);
    expect(chain(birds).gain).toBeCloseTo(0.5 * 0.8);
    expect(dawn.ctx.playing(CRICKETS)).toHaveLength(0);

    const cloudy = await ready();
    cloudy.audio.tick(1000, 'cloudy', 'day');
    expect(chain(cloudy.ctx.playing(BIRDS)[0]).gain).toBeCloseTo(0.5 * 0.28);

    const fading = await ready();
    fading.audio.tick(1000, 'clear', 'day');
    expect(chain(fading.ctx.playing(BIRDS)[0]).gain).toBeCloseTo(0.5 * 0.5);

    for (const [weather, phase] of [['fog', 'day'], ['rain', 'dawn'], ['clear', 'night']] as const) {
      const quiet = await ready();
      quiet.audio.tick(2000, weather, phase);
      expect(quiet.ctx.playing(BIRDS)).toHaveLength(0);
    }
  });

  it('loops crickets at dusk and night, not in rain or a storm, at 0.6 times the ambient level', async () => {
    const night = await ready();
    night.audio.tick(2000, 'clear', 'night');
    const [crickets] = night.ctx.playing(CRICKETS);
    expect(crickets?.playbackRate.value).toBe(0.85);
    expect(chain(crickets).filter.frequency.value).toBe(5000);
    expect(chain(crickets).gain).toBeCloseTo(0.6 * 0.82);
    const dusk = await ready();
    dusk.audio.tick(2000, 'fog', 'dusk');
    expect(chain(dusk.ctx.playing(CRICKETS)[0]).gain).toBeCloseTo(0.6 * 0.7);
    for (const weather of ['rain', 'storm'] as const) {
      const wet = await ready();
      wet.audio.tick(2000, weather, 'night');
      expect(wet.ctx.playing(CRICKETS)).toHaveLength(0);
      expect(wet.ctx.playing(BIRDS)).toHaveLength(0);
    }
  });

  it('stops the birds a few seconds after rain silences them, and starts a new loop when it clears', async () => {
    const { audio: engine, ctx } = await ready();
    engine.tick(2000, 'clear', 'day');
    expect(ctx.playing(BIRDS)).toHaveLength(1);
    for (let second = 1; second <= 3; second++) {
      ctx.currentTime = second;
      engine.tick(1000, 'rain', 'day');
    }
    expect(ctx.playing(BIRDS)).toHaveLength(1);
    ctx.currentTime = 5;
    engine.tick(1000, 'rain', 'day');
    expect(ctx.playing(BIRDS)).toHaveLength(0);
    ctx.currentTime = 6;
    engine.tick(1000, 'clear', 'day');
    expect(ctx.playing(BIRDS)).toHaveLength(1);
    expect(ctx.sources.filter((source) => source.buffer?.duration === BIRDS)).toHaveLength(2);
  });

  it('starts each loop at a random point in the recording, the same one for the same seed', async () => {
    const offsets: number[] = [];
    for (let run = 0; run < 2; run++) {
      const { audio: engine, ctx } = await ready();
      engine.tick(2000, 'clear', 'day');
      offsets.push(ctx.playing(BIRDS)[0]?.offset ?? -1);
    }
    expect(offsets[0]).toBeGreaterThan(0);
    expect(offsets[0]).toBeLessThan(BIRDS);
    expect(offsets[1]).toBe(offsets[0]);
  });

  it('is silent until the recordings load, and a failed one stays silent with one warning', async () => {
    const early = audio();
    early.audio.unlock();
    early.audio.tick(2000, 'clear', 'dawn');
    early.audio.hearWork('mia', 'mine', 4, 10, 4, 100, 80, 2, 200, 160);
    expect(early.ctx.playing(BIRDS)).toHaveLength(0);
    expect(early.audio.activeEventVoices).toBe(0);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const withoutBirds = Object.fromEntries(Object.entries(FAKE_DURATIONS).filter(([file]) => file !== 'audio/birds.mp3'));
    const { audio: engine, ctx } = await ready('full', withoutBirds);
    for (let second = 0; second < 5; second++) {
      ctx.currentTime = second;
      engine.tick(1000, 'clear', 'dawn');
    }
    expect(ctx.playing(BIRDS)).toHaveLength(0);
    expect(warn).toHaveBeenCalledTimes(1);
    engine.tick(1000, 'clear', 'night');
    expect(ctx.playing(CRICKETS)).toHaveLength(1);
  });

  it('plays a recorded pick blow, never the same twice running, at rate 0.9 to 1.02 and its share of the blow gain', async () => {
    const { audio: engine, ctx } = await ready();
    const chosen: number[] = [];
    for (let i = 0; i < 30; i++) {
      ctx.currentTime = i;
      engine.hearWork(`v${i}`, 'mine', 4, 10, 4, 100, 80, 2, 200, 160);
      const source = ctx.sources.at(-1);
      chosen.push(PICKS.indexOf(source?.buffer?.duration ?? 0));
      expect(source?.loop).toBe(false);
      expect(source?.playbackRate.value).toBeGreaterThanOrEqual(0.9);
      expect(source?.playbackRate.value).toBeLessThanOrEqual(1.02);
      expect(ctx.gains.at(-1)?.gain.value).toBeCloseTo(1.4);
    }
    expect(chosen.every((pick, i) => pick >= 0 && pick !== chosen[i - 1])).toBe(true);
    expect(new Set(chosen).size).toBe(3);
  });

  it('plays a recorded hammer blow, never the same twice running, at rate 0.92 to 1.06 and its share of the blow gain', async () => {
    const { audio: engine, ctx } = await ready();
    const chosen: number[] = [];
    for (let i = 0; i < 30; i++) {
      ctx.currentTime = i;
      engine.hearWork(`v${i}`, 'build', 4, 9, 4, 100, 80, 2, 200, 160);
      const source = ctx.sources.at(-1);
      chosen.push(HAMMERS.indexOf(source?.buffer?.duration ?? 0));
      expect(source?.loop).toBe(false);
      expect(source?.playbackRate.value).toBeGreaterThanOrEqual(0.92);
      expect(source?.playbackRate.value).toBeLessThanOrEqual(1.06);
      expect(ctx.gains.at(-1)?.gain.value).toBeCloseTo(0.22);
    }
    expect(chosen.every((hammer, i) => hammer >= 0 && hammer !== chosen[i - 1])).toBe(true);
    expect(new Set(chosen).size).toBe(2);
  });

  it('gives villagers hammering in step different pitches, and hammers only on their landing frame', async () => {
    const { audio: engine, ctx } = await ready();
    for (const id of ['a', 'b', 'c', 'd']) engine.hearWork(id, 'build', 4, 9, 4, 100, 80, 2, 200, 160);
    const rates = ctx.sources.filter((s) => HAMMERS.includes(s.buffer?.duration ?? 0)).map((s) => s.playbackRate.value);
    expect(rates).toHaveLength(4);
    expect(new Set(rates).size).toBe(4);
    const before = ctx.sources.length;
    engine.hearWork('e', 'build', 2, 9, 4, 100, 80, 2, 200, 160);
    engine.hearWork('e', 'none', 4, 9, 4, 100, 80, 2, 200, 160);
    engine.hearWork('a', 'build', 4, 9, 4, 100, 80, 2, 200, 160);
    expect(ctx.sources).toHaveLength(before);
  });

  it('is silent for the hammer before it loads, when off screen, and when its file failed', async () => {
    const early = audio();
    early.audio.unlock();
    early.audio.hearWork('mia', 'build', 4, 9, 4, 100, 80, 2, 200, 160);
    expect(early.audio.activeEventVoices).toBe(0);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const withoutHammers = Object.fromEntries(Object.entries(FAKE_DURATIONS).filter(([file]) => !file.includes('hammer')));
    const failed = await ready('full', withoutHammers);
    failed.audio.hearWork('mia', 'build', 4, 9, 4, 100, 80, 2, 200, 160);
    expect(failed.audio.activeEventVoices).toBe(0);
    expect(warn).toHaveBeenCalledTimes(2);

    const { audio: engine } = await ready();
    engine.hearWork('off', 'build', 4, 9, 4, -10, 40, 2, 200, 160);
    expect(engine.activeEventVoices).toBe(0);
  });

  it('counts hammer blows in the same voice cap as the axe and pick, and eco keeps three', async () => {
    const full = await ready('full');
    for (let i = 0; i < 4; i++) full.audio.hearWork(`h${i}`, 'build', 4, 9, 4, 100, 80, 2, 200, 160);
    for (let i = 0; i < 4; i++) full.audio.hearWork(`c${i}`, 'chop', 4, 10, 4, 100, 80, 2, 200, 160);
    expect(full.audio.activeEventVoices).toBe(6);
    const eco = await ready('eco');
    for (let i = 0; i < 5; i++) eco.audio.hearWork(`e${i}`, 'build', 4, 9, 4, 40, 40, 2, 200, 160);
    expect(eco.audio.activeEventVoices).toBe(3);
  });

  it('never keeps more event voices than the cap, and eco keeps three', async () => {
    const full = await ready('full');
    for (let i = 0; i < 10; i++) full.audio.hearWork(`v${i}`, 'chop', 4, 10, 4, 100, 80, 2, 200, 160);
    expect(full.audio.activeEventVoices).toBe(6);
    const from = full.ctx.frequencies[0]?.sets[0] ?? 0;
    const to = full.ctx.frequencies[0]?.sets[1] ?? 0;
    expect(from).toBeGreaterThanOrEqual(CHOP_FROM_HZ * (1 - PITCH_SPREAD));
    expect(from).toBeLessThanOrEqual(CHOP_FROM_HZ * (1 + PITCH_SPREAD));
    expect(to).toBeGreaterThanOrEqual(CHOP_TO_HZ * (1 - PITCH_SPREAD));
    expect(to).toBeLessThanOrEqual(CHOP_TO_HZ * (1 + PITCH_SPREAD));

    const eco = await ready('eco');
    for (let i = 0; i < 8; i++) eco.audio.hearWork(`e${i}`, 'mine', 4, 10, 4, 40, 40, 2, 200, 160);
    expect(eco.audio.activeEventVoices).toBe(3);
  });

  it('does not play a blow that is off screen or still on the same landing frame', async () => {
    const { audio: engine } = await ready();
    engine.hearWork('off', 'chop', 4, 10, 4, -10, 40, 2, 200, 160);
    expect(engine.activeEventVoices).toBe(0);
    engine.hearWork('mia', 'chop', 4, 10, 4, 100, 80, 2, 200, 160);
    engine.hearWork('mia', 'chop', 4, 10, 4, 100, 80, 2, 200, 160);
    expect(engine.activeEventVoices).toBe(1);
  });

  it('stops the loops and blows when muted, and starts again when unmuted', async () => {
    const { audio: engine, ctx } = await ready();
    engine.tick(2000, 'clear', 'dawn');
    const [birds] = ctx.playing(BIRDS);
    ctx.currentTime = 1;
    engine.setMuted(true);
    expect(birds?.stoppedAt).toBeCloseTo(1.1);
    const count = ctx.sources.length;
    ctx.currentTime = 2;
    engine.tick(1000, 'clear', 'dawn');
    engine.hearWork('mia', 'mine', 4, 10, 4, 100, 80, 2, 200, 160);
    engine.hearWork('tom', 'chop', 4, 10, 4, 100, 80, 2, 200, 160);
    engine.hearWork('amy', 'build', 4, 9, 4, 100, 80, 2, 200, 160);
    expect(ctx.sources).toHaveLength(count);
    expect(engine.activeEventVoices).toBe(0);
    expect(birds?.connected).toBe(false);
    engine.setMuted(false);
    engine.tick(100, 'clear', 'dawn');
    expect(ctx.playing(BIRDS)).toHaveLength(1);
  });

  it('suspends the context while the page is hidden, resumes when it shows, and starts nothing meanwhile', async () => {
    const { audio: engine, ctx } = await ready();
    engine.setHidden(true);
    expect(ctx.state).toBe('suspended');
    ctx.currentTime = 5;
    engine.tick(2000, 'clear', 'dawn');
    expect(ctx.playing(BIRDS)).toHaveLength(0);
    engine.setHidden(false);
    expect(ctx.state).toBe('running');
    engine.tick(100, 'clear', 'dawn');
    expect(ctx.playing(BIRDS)).toHaveLength(1);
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
