import { describe, expect, it } from 'vitest';
import { RenderLoop, type FrameScheduler, type VisibilitySource } from './render-loop.js';

class FakeScheduler implements FrameScheduler {
  pending: { delay: number; callback: (t: number) => void } | undefined;
  schedule(delayMs: number, callback: (timeMs: number) => void): () => void {
    const entry = { delay: delayMs, callback };
    this.pending = entry;
    return () => {
      if (this.pending === entry) this.pending = undefined;
    };
  }
  fire(time: number): void {
    const pending = this.pending;
    this.pending = undefined;
    pending?.callback(time);
  }
}

class FakeVisibility implements VisibilitySource {
  hidden = false;
  private listener: (() => void) | undefined;
  isHidden(): boolean {
    return this.hidden;
  }
  onChange(listener: () => void): () => void {
    this.listener = listener;
    return () => (this.listener = undefined);
  }
  set(hidden: boolean): void {
    this.hidden = hidden;
    this.listener?.();
  }
}

function setup(active = false) {
  const scheduler = new FakeScheduler();
  const visibility = new FakeVisibility();
  const frames: number[] = [];
  const state = { active };
  const loop = new RenderLoop(
    { frame: (delta) => frames.push(delta), isActive: () => state.active, maxDeltaMs: 100 },
    scheduler,
    visibility,
  );
  return { loop, scheduler, visibility, frames, state };
}

describe('RenderLoop', () => {
  it('does nothing until started', () => {
    const { scheduler } = setup();
    expect(scheduler.pending).toBeUndefined();
  });

  it('runs every display frame while active', () => {
    const { loop, scheduler, frames } = setup(true);
    loop.start();
    scheduler.fire(0);
    expect(scheduler.pending?.delay).toBe(0);
    scheduler.fire(16);
    expect(frames).toEqual([0, 16]);
  });

  it('waits between frames when ambient (about 20 fps)', () => {
    const { loop, scheduler } = setup(false);
    loop.start();
    scheduler.fire(0);
    expect(scheduler.pending?.delay).toBeCloseTo(50 - 1000 / 60);
  });

  it('changes the active rate while running and skips early display frames', () => {
    const { loop, scheduler, frames } = setup(true);
    loop.start();
    scheduler.fire(0);
    loop.setRates(30, 12);
    expect(scheduler.pending?.delay).toBe(0);
    scheduler.fire(16);
    expect(scheduler.pending?.delay).toBeCloseTo(1000 / 30 - 1000 / 60);
    scheduler.fire(32);
    expect(frames).toEqual([0, 16]);
    scheduler.fire(49);
    expect(frames).toEqual([0, 16, 33]);
    loop.setRates(60, 20);
    scheduler.fire(66);
    expect(scheduler.pending?.delay).toBe(0);
  });

  it('replaces the pending ambient wait when its rate changes', () => {
    const { loop, scheduler, frames } = setup();
    loop.start();
    scheduler.fire(0);
    const previous = scheduler.pending;
    loop.setRates(20, 6);
    expect(scheduler.pending).not.toBe(previous);
    expect(scheduler.pending?.delay).toBe(0);
    scheduler.fire(16);
    expect(scheduler.pending?.delay).toBeCloseTo(1000 / 6 - 1000 / 60);
    scheduler.fire(183);
    expect(frames).toEqual([0, 16, 100]);
  });

  it('keeps the requested cadence when it does not divide the display refresh rate', () => {
    const { loop, scheduler, frames } = setup(true);
    loop.setRates(20, 6);
    loop.start();
    for (let refresh = 0; refresh <= 144; refresh++) {
      scheduler.fire(refresh * 1000 / 144);
    }
    expect(frames).toHaveLength(21);
  });

  it('nudge skips the ambient wait', () => {
    const { loop, scheduler } = setup(false);
    loop.start();
    scheduler.fire(0);
    loop.nudge();
    expect(scheduler.pending?.delay).toBe(0);
  });

  it('stops and resumes, without counting stopped time', () => {
    const { loop, scheduler, frames } = setup(true);
    loop.start();
    scheduler.fire(0);
    loop.stop();
    expect(loop.running).toBe(false);
    expect(scheduler.pending).toBeUndefined();
    loop.start();
    scheduler.fire(5000);
    expect(frames).toEqual([0, 0]);
  });

  it('pauses while hidden and resumes when visible again', () => {
    const { loop, scheduler, visibility } = setup(true);
    loop.start();
    visibility.set(true);
    expect(loop.running).toBe(false);
    expect(scheduler.pending).toBeUndefined();
    visibility.set(false);
    expect(loop.running).toBe(true);
  });

  it('does not start while hidden', () => {
    const { loop, visibility } = setup(true);
    visibility.hidden = true;
    loop.start();
    expect(loop.running).toBe(false);
  });

  it('caps long frame gaps', () => {
    const { loop, scheduler, frames } = setup(true);
    loop.start();
    scheduler.fire(0);
    scheduler.fire(1000);
    expect(frames).toEqual([0, 100]);
  });
});
