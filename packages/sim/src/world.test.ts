import { describe, expect, it } from 'vitest';
import type { SimEvent } from './events.js';
import { readSnapshot } from './persistence/snapshot.js';
import { World } from './world.js';

// The package compiles without DOM or Node types; the timing test only needs this one clock.
declare const performance: { now(): number };

/** The same scripted inputs every time: steps of fixed size plus director intents at fixed times. */
function drive(world: World, minutes: number, log?: SimEvent[]): void {
  const off = log === undefined ? () => undefined : world.on((e) => log.push(e));
  const ticks = (minutes * 60_000) / 100;
  for (let i = 0; i < ticks; i++) {
    world.step(100);
    if (i % 1200 === 600) {
      const v = world.villagers()[i % 5];
      if (v !== undefined) world.submitIntent({ villagerId: v.id, actionId: 'chop_tree', target: { type: 'none' }, source: 'director' });
    }
  }
  off();
}

const json = (w: World): string => JSON.stringify(w.snapshot());

describe('determinism', () => {
  it('the same seed and inputs give identical worlds; a different seed does not', () => {
    const a = World.generate({ seed: 42, villagerCount: 12 });
    const b = World.generate({ seed: 42, villagerCount: 12 });
    const c = World.generate({ seed: 43, villagerCount: 12 });
    expect(json(a)).toBe(json(b));
    expect(json(a)).not.toBe(json(c));
    drive(a, 6);
    drive(b, 6);
    expect(json(a)).toBe(json(b));
  });

  it('a big step equals the same time in small steps', () => {
    const a = World.generate({ seed: 9, villagerCount: 6 });
    const b = World.generate({ seed: 9, villagerCount: 6 });
    for (let i = 0; i < 1200; i++) a.step(250);
    b.step(300_000);
    expect(json(a)).toBe(json(b));
  });
});

describe('snapshots', () => {
  it('restoring and stepping gives exactly the same world and events as never having saved', () => {
    const original = World.generate({ seed: 'save-me', villagerCount: 16 });
    drive(original, 5);
    // Save while things are in flight: some villagers mid-walk, some mid-action.
    const phases = original.villagers().map((v) => v.task?.phase);
    expect(phases).toContain('walking');
    expect(phases).toContain('performing');
    const saved = JSON.parse(JSON.stringify(original.snapshot())) as unknown;
    const restored = World.restore(saved);
    expect(json(restored)).toBe(json(original));

    const before: SimEvent[] = [];
    const after: SimEvent[] = [];
    drive(original, 8, before);
    drive(restored, 8, after);
    expect(JSON.stringify(after)).toBe(JSON.stringify(before));
    expect(json(restored)).toBe(json(original));
    expect(restored.digest()).toBe(original.digest());
  });

  it('keeps user ownership, zones, busy locks and autonomy settings', () => {
    const world = World.generate({ mode: 'creative', seed: 1, villagerCount: 3 });
    world.applyUserEdit({ type: 'protectZone', id: 'home', label: 'home', rect: { x0: 1, y0: 1, x1: 3, y1: 3 } });
    world.applyUserEdit({ type: 'setGround', x: 10, y: 10, ground: 'dirt' });
    const id = world.villagers()[0]?.id ?? '';
    world.setVillagerBusy(id, true, 'deploying');
    world.autonomy.setIntervalMs(4000);
    const restored = World.restore(JSON.parse(JSON.stringify(world.snapshot())));
    expect(restored.zones()).toEqual(world.zones());
    expect(restored.map.isUserTile(10, 10)).toBe(true);
    expect(restored.villager(id)?.busy).toEqual({ reason: 'deploying' });
    expect(restored.autonomy.intervalMs).toBe(4000);
  });

  it('refuses snapshots of another format or version', () => {
    const snap = World.generate({ seed: 1, villagerCount: 1 }).snapshot();
    expect(() => readSnapshot({ ...snap, version: 99 })).toThrow(/version 99/);
    expect(() => readSnapshot({ hello: 'world' })).toThrow(/Not a world snapshot/);
  });
});

describe('scripted life', () => {
  // Two seconds alone, but far longer when every test file runs at once on a busy machine.
  it('keeps 30 villagers busy for two simulated hours without errors, deadlocks or losing the forest', { timeout: 30_000 }, () => {
    const world = World.generate({ seed: 'long-life', villagerCount: 30 });
    const { target } = world.forest();
    const started = new Map<string, number>();
    const finishedBy = new Map<string, number>();
    let failed = 0;
    let finished = 0;
    let longest = 0;
    world.on((e) => {
      if (e.type === 'intentAccepted') started.set(e.villagerId, e.timeMs);
      if (e.type === 'actionFinished' || e.type === 'taskEnded') {
        const t0 = started.get(e.villagerId);
        if (t0 !== undefined) longest = Math.max(longest, e.timeMs - t0);
      }
      if (e.type === 'actionFinished') {
        finished++;
        finishedBy.set(e.villagerId, (finishedBy.get(e.villagerId) ?? 0) + 1);
      }
      if (e.type === 'taskEnded' && e.outcome === 'failed') failed++;
    });
    const treeCounts: number[] = [];
    for (let minute = 0; minute < 120; minute++) {
      world.step(60_000);
      if (minute % 10 === 9) treeCounts.push(world.forest().trees);
    }
    // Everyone kept doing things; no task ran on for more than a few minutes.
    for (const v of world.villagers()) expect(finishedBy.get(v.id) ?? 0).toBeGreaterThan(30);
    expect(longest).toBeLessThan(5 * 60_000);
    expect(failed / finished).toBeLessThan(0.1);
    // The woods neither vanish nor take over.
    for (const n of treeCounts) {
      expect(n).toBeGreaterThan(target * 0.7);
      expect(n).toBeLessThanOrEqual(Math.ceil(target * world.theme.forest.maxGrowth) + 5);
    }
  });

  it('can be switched off, and then nobody moves unless asked', () => {
    const world = World.generate({ seed: 2, villagerCount: 5, autonomy: { enabled: false } });
    const before = JSON.stringify(world.villagers().map((v) => [v.x, v.y]));
    world.step(5 * 60_000);
    expect(JSON.stringify(world.villagers().map((v) => [v.x, v.y]))).toBe(before);
    world.autonomy.setEnabled(true);
    world.step(60_000);
    expect(JSON.stringify(world.villagers().map((v) => [v.x, v.y]))).not.toBe(before);
  });

  it('day turns to night and villagers sleep', () => {
    const world = World.generate({ seed: 4, villagerCount: 6, clock: { dayLengthMs: 4 * 60_000 } });
    const phases: string[] = [];
    let slept = 0;
    world.on((e) => {
      if (e.type === 'dayPhaseChanged') phases.push(e.phase);
      if (e.type === 'actionFinished' && e.actionId === 'sleep') slept++;
    });
    world.step(4 * 60_000);
    expect(phases).toEqual(['dusk', 'night', 'dawn', 'day']);
    expect(slept).toBeGreaterThan(0);
  });
});

describe('performance', () => {
  it('30 villagers on the default map: a simulated hour at 10 ticks a second stays cheap', () => {
    const world = World.generate({ seed: 'perf', villagerCount: 30 });
    world.step(60_000); // warm-up
    const t0 = performance.now();
    for (let i = 0; i < 36_000; i++) world.step(100);
    const elapsed = performance.now() - t0;
    // About 0.6 s on the development machine. The limit is loose on purpose: this guards against
    // a tenfold regression, and a tight limit fails on a busy machine or a slow shared CI runner.
    expect(elapsed).toBeLessThan(8000);
  });
});
