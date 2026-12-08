import { describe, expect, it } from 'vitest';
import { FakeContext, silentBuffer } from './fake-context.js';
import { BIRDS_LOOP, CRICKETS_LOOP, LOOP_IDLE_SEC, LoopLayer } from './loops.js';

describe('ambient loops', () => {
  it('plays birds as one looping source through a 5.5 kHz low-pass at rate 0.92 and gain 0.5 at full level', () => {
    const ctx = new FakeContext();
    const layer = new LoopLayer(BIRDS_LOOP, () => 0.25);
    const buffer = silentBuffer(30, ctx.sampleRate);
    layer.update(ctx, ctx.destination, 1, buffer, 2);
    const [source] = ctx.playing(30);
    expect(ctx.sources).toHaveLength(1);
    expect(source?.loop).toBe(true);
    expect(source?.playbackRate.value).toBe(0.92);
    expect(source?.startedAt).toBe(2);
    expect(source?.offset).toBe(7.5);
    expect(ctx.filters.map((f) => [f.type, f.frequency.value, f.Q.value])).toEqual([['lowpass', 5500, 0.7]]);
    expect(ctx.gains[0]?.gain.value).toBe(0.5);
    layer.update(ctx, ctx.destination, 0.28, buffer, 2.1);
    expect(ctx.gains[0]?.gain.value).toBeCloseTo(0.14);
    expect(ctx.sources).toHaveLength(1);
  });

  it('plays crickets through a 5 kHz low-pass at rate 0.85 and gain 0.6 at full level', () => {
    const ctx = new FakeContext();
    new LoopLayer(CRICKETS_LOOP, () => 0).update(ctx, ctx.destination, 1, silentBuffer(11, ctx.sampleRate), 0);
    expect(ctx.sources[0]?.playbackRate.value).toBe(0.85);
    expect(ctx.filters[0]?.frequency.value).toBe(5000);
    expect(ctx.gains[0]?.gain.value).toBe(0.6);
  });

  it('stays silent until its sound has loaded', () => {
    const ctx = new FakeContext();
    const layer = new LoopLayer(BIRDS_LOOP, () => 0);
    expect(layer.update(ctx, ctx.destination, 1, undefined, 0)).toBeUndefined();
    expect(ctx.sources).toHaveLength(0);
  });

  it('stops a loop silent for more than a few seconds and starts a fresh one when heard again', () => {
    const ctx = new FakeContext();
    const offsets = [0.1, 0.6];
    const layer = new LoopLayer(BIRDS_LOOP, () => offsets.shift() ?? 0);
    const buffer = silentBuffer(10, ctx.sampleRate);
    layer.update(ctx, ctx.destination, 0.5, buffer, 0);
    expect(layer.update(ctx, ctx.destination, 0, buffer, 1)).toBeUndefined();
    expect(ctx.gains[0]?.gain.value).toBe(0);
    expect(layer.update(ctx, ctx.destination, 0, buffer, LOOP_IDLE_SEC)).toBeUndefined();
    expect(ctx.sources[0]?.stoppedAt).toBeUndefined();
    const stopped = layer.update(ctx, ctx.destination, 0, buffer, LOOP_IDLE_SEC + 0.5);
    expect(stopped?.endAt).toBe(LOOP_IDLE_SEC + 0.5);
    expect(ctx.sources[0]?.stoppedAt).toBe(LOOP_IDLE_SEC + 0.5);
    stopped?.release();
    expect(ctx.sources[0]?.connected).toBe(false);
    layer.update(ctx, ctx.destination, 0.1, buffer, 10);
    expect(ctx.sources).toHaveLength(2);
    expect(ctx.sources[1]?.offset).toBe(6);
  });

  it('stops at a given time when told to, and only once', () => {
    const ctx = new FakeContext();
    const layer = new LoopLayer(CRICKETS_LOOP, () => 0);
    layer.update(ctx, ctx.destination, 1, silentBuffer(11, ctx.sampleRate), 0);
    expect(layer.stop(0.1)?.endAt).toBe(0.1);
    expect(ctx.sources[0]?.stoppedAt).toBe(0.1);
    expect(layer.stop(0.2)).toBeUndefined();
  });
});
