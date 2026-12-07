import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AppSnapshot, TimeOfDayChoice, VillagerActivity, WeatherChoice, WorldUpdate } from '@agentverse/protocol';
import { World } from '@agentverse/sim';
import { LOOK_PRESETS, pickLook } from '../looks.js';
import { InMemoryDocumentStore, type Scheduler } from '../ports.js';
import { AgentWorldLink, worldHoldFor, type WorldLinkPort } from './agent-world-link.js';
import { WorldService } from './world-service.js';
import { buildWorldView, translateEvent } from './world-translation.js';

/** A clock and scheduler that move only when told to. */
class FakeTime implements Scheduler {
  now = 1_000_000;
  private queue: { at: number; callback: () => void; cancelled: boolean }[] = [];
  schedule(delayMs: number, callback: () => void): () => void {
    const entry = { at: this.now + Math.max(0, delayMs), callback, cancelled: false };
    this.queue.push(entry);
    return () => {
      entry.cancelled = true;
    };
  }
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      this.queue = this.queue.filter((e) => !e.cancelled);
      const next = this.queue.filter((e) => e.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.queue.splice(this.queue.indexOf(next), 1);
      this.now = next.at;
      next.callback();
    }
    this.now = end;
  }
}

function service(store = new InMemoryDocumentStore(), time = new FakeTime()) {
  const logs: string[] = [];
  const errors: string[] = [];
  const world = new WorldService({
    store,
    scheduler: time,
    now: () => time.now,
    newSeed: () => 7,
    reportError: (message) => errors.push(message),
    log: (message) => logs.push(message),
  });
  return { world, time, store, logs, errors };
}

describe('looks', () => {
  it('lists exactly the presets of the medieval art theme', () => {
    const manifest = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../../../assets/manifest.json'), 'utf8')) as {
      themes: { medieval: { presets: string[] } };
    };
    expect([...LOOK_PRESETS].sort()).toEqual([...manifest.themes.medieval.presets].sort());
  });

  it('hands out unworn looks first, then the least worn', () => {
    const worn = LOOK_PRESETS.slice(0, 3).map((preset) => ({ preset }));
    expect(pickLook(worn).preset).toBe(LOOK_PRESETS[3]);
    const all = [...LOOK_PRESETS.map((preset) => ({ preset })), { preset: LOOK_PRESETS[0] }];
    expect(pickLook(all).preset).toBe(LOOK_PRESETS[1]);
  });
});

describe('world translation', () => {
  it('builds a complete view of a generated world', () => {
    const world = World.generate({ seed: 3, villagerCount: 4 });
    const view = buildWorldView(world, { x: 5, y: 5 });
    expect(view.ground).toHaveLength(view.width * view.height);
    expect(view.water).toHaveLength(view.width * view.height);
    expect(view.water.some((d) => d > 0)).toBe(true);
    expect(view.villagers).toHaveLength(4);
    expect(view.features.length).toBeGreaterThan(0);
    expect(view.featureKinds.find((k) => k.id === 'tree')?.tags).toContain('choppable');
  });

  it('turns movement, actions and feature changes into view changes', () => {
    expect(translateEvent({ type: 'movementPlanned', timeMs: 10, villagerId: 'mia', from: { x: 1, y: 1 }, steps: [{ x: 2, y: 1, atMs: 460 }] }, () => undefined)).toEqual([
      { type: 'movement', villagerId: 'mia', plan: { startMs: 10, from: { x: 1, y: 1 }, steps: [{ x: 2, y: 1, atMs: 460 }] } },
    ]);
    const ended = translateEvent({ type: 'actionFinished', timeMs: 5, villagerId: 'mia', actionId: 'chop_tree', source: 'user', summary: 'Mia chopped' }, () => undefined);
    expect(ended.map((c) => c.type)).toEqual(['action-ended', 'task']);
    expect(translateEvent({ type: 'featureChanged', timeMs: 1, x: 3, y: 4, before: null, after: null, by: 'user' }, () => undefined)).toEqual([
      { type: 'feature', x: 3, y: 4, feature: null },
    ]);
  });
});

describe('WorldService', () => {
  it('generates a world, ticks it and saves a snapshot regularly and at stop', async () => {
    const { world, time, store, logs } = service();
    await world.start();
    expect(world.inhabitants()).toHaveLength(8);
    const updates: WorldUpdate[] = [];
    world.onUpdate((u) => updates.push(u));
    time.advance(5000);
    expect(updates.length).toBeGreaterThan(0);
    expect(world.world.timeMs).toBeGreaterThanOrEqual(4800);
    time.advance(30_000);
    await world.stop();
    expect(store.saved).toBeDefined();
    expect(logs.some((l) => l.startsWith('World created'))).toBe(true);
    expect(logs).toContain('World snapshot saved.');
  });

  it('restores a saved world instead of generating one', async () => {
    const first = service();
    await first.world.start();
    first.time.advance(2000);
    await first.world.stop();
    const second = service(first.store);
    await second.world.start();
    expect(second.logs.some((l) => l.startsWith('World restored'))).toBe(true);
    expect(second.world.inhabitants()).toEqual(first.world.inhabitants());
  });

  it('starts a new world when the saved one cannot be read', async () => {
    const { world, errors } = service(new InMemoryDocumentStore({ format: 'nonsense' }));
    await world.start();
    expect(errors).toHaveLength(1);
    expect(world.inhabitants()).toHaveLength(8);
  });

  it('gives a task to the nearest free villager when none is named, and explains refusals', async () => {
    const { world } = service();
    await world.start();
    const accepted = world.submit({ actionId: 'wander' });
    expect(accepted.accepted).toBe(true);
    const refused = world.submit({ villagerId: 'nobody', actionId: 'wander' });
    expect(refused).toEqual({ accepted: false, reason: expect.stringMatching(/^There is no villager/) });
    const dam = world.submit({ actionId: 'build_dam', target: { type: 'tile', x: 0, y: 0 } });
    expect(dam.accepted).toBe(false);
  });

  it('holds the weather at once, tells the view, keeps the hold across a restart, and lets go on request', async () => {
    const first = service();
    await first.world.start();
    const changes: WorldUpdate['changes'][number][] = [];
    first.world.onUpdate((u) => changes.push(...u.changes));
    expect(first.world.view()).toMatchObject({ weather: 'clear', weatherHeld: false });
    first.world.setGameMode('creative');
    expect(first.world.setWeather('storm')).toEqual({ ok: true, summary: 'The weather is held on storm.' });
    expect(first.world.view()).toMatchObject({ weather: 'storm', weatherHeld: true });
    expect(changes).toContainEqual({ type: 'weather', weather: 'storm' });
    expect(changes).toContainEqual({ type: 'weather-hold', held: true });
    // Longer than any natural spell: the storm stays.
    first.time.advance(25 * 60_000);
    expect(first.world.view()).toMatchObject({ weather: 'storm', weatherHeld: true });
    await first.world.stop();

    const second = service(first.store);
    await second.world.start();
    expect(second.world.view()).toMatchObject({ weather: 'storm', weatherHeld: true });
    const seen: WorldUpdate['changes'][number][] = [];
    second.world.onUpdate((u) => seen.push(...u.changes));
    expect(second.world.setWeather('automatic')).toEqual({ ok: true, summary: 'The weather changes by itself again.' });
    expect(second.world.view()).toMatchObject({ weather: 'storm', weatherHeld: false });
    expect(seen).toContainEqual({ type: 'weather-hold', held: false });
    second.time.advance(25 * 60_000);
    expect(second.world.view().weather, 'the sky should have moved on by itself').not.toBe('storm');
    await second.world.stop();
  });

  it('refuses a weather it does not know, with the simulation reason, and holds nothing', async () => {
    const { world } = service();
    await world.start();
    world.setGameMode('creative');
    expect(world.setWeather('hail' as WeatherChoice)).toEqual({ ok: false, reason: 'Unknown weather "hail".' });
    expect(world.view().weatherHeld).toBe(false);
    await world.stop();
  });

  it('validates time choices and sends the phase and hold changes to the view', async () => {
    const { world } = service();
    await world.start();
    for (const choice of ['night', 'automatic'] as const) {
      expect(world.setTimeOfDay(choice)).toEqual({
        ok: false, reason: 'In Survival the day passes by itself. Switch to Creative to choose it.',
      });
    }
    world.setGameMode('creative');
    expect(world.setTimeOfDay('noon' as TimeOfDayChoice)).toEqual({ ok: false, reason: 'Unknown time of day "noon".' });
    expect(world.view().timeOfDayHeld).toBe(false);

    const changes: WorldUpdate['changes'][number][] = [];
    world.onUpdate((update) => changes.push(...update.changes));
    expect(world.setTimeOfDay('night').ok).toBe(true);
    expect(world.view()).toMatchObject({ dayPhase: 'night', timeOfDayHeld: true });
    expect(changes).toContainEqual({ type: 'day-phase', phase: 'night', day: 0 });
    expect(changes).toContainEqual({ type: 'time-of-day-hold', held: true });

    world.setGameMode('survival');
    expect(world.view()).toMatchObject({ dayPhase: 'night', timeOfDayHeld: false });
    expect(changes).toContainEqual({ type: 'time-of-day-hold', held: false });
    await world.stop();
  });

  it('adopts a villager from before the world existed', async () => {
    const { world } = service();
    await world.start();
    world.adopt({ id: 'old-pip', name: 'Pip' });
    expect(world.inhabitants().map((i) => i.id)).toContain('old-pip');
  });
});

class FakeLinkWorld implements WorldLinkPort {
  readonly calls: string[] = [];
  setBusy(id: string, busy: boolean): void {
    this.calls.push(`${id} busy=${busy}`);
  }
  sendTo(id: string, tile: { x: number; y: number }): void {
    this.calls.push(`${id} to ${tile.x},${tile.y}`);
  }
  workSpot(taken: readonly { x: number; y: number }[]): { x: number; y: number } {
    return { x: taken.length * 2, y: 0 };
  }
}

function snapshot(activities: Record<string, VillagerActivity>): AppSnapshot {
  return {
    credentials: { hasApiKey: false, encryptionAvailable: true },
    villagers: Object.entries(activities).map(([id, activity]) => ({
      activity,
      journal: [],
      profile: { id, name: id, providerId: 'simulated', model: 'm', trust: 'ask-risky', workspaceDir: '/w', createdAt: '', lastActiveAt: '' },
    })),
  };
}

describe('AgentWorldLink', () => {
  it('holds villagers out of village life for anything but an idle conversation', () => {
    expect(worldHoldFor('idle').busy).toBe(false);
    for (const activity of ['working', 'waiting-approval', 'has-result', 'dormant'] as const) {
      expect(worldHoldFor(activity).busy).toBe(true);
    }
  });

  it('sends working villagers to separate work spots and frees them when idle', () => {
    const world = new FakeLinkWorld();
    const link = new AgentWorldLink(world);
    link.update(snapshot({ mia: 'idle', otto: 'dormant' }));
    expect(world.calls).toEqual(['mia busy=false', 'otto busy=true']);
    world.calls.length = 0;
    link.update(snapshot({ mia: 'working', otto: 'working' }));
    expect(world.calls).toEqual(['mia busy=true', 'mia to 0,0', 'otto busy=true', 'otto to 2,0']);
    world.calls.length = 0;
    // After an approval it walks back to the same spot.
    link.update(snapshot({ mia: 'waiting-approval', otto: 'working' }));
    link.update(snapshot({ mia: 'working', otto: 'working' }));
    expect(world.calls).toEqual(['mia busy=true', 'mia busy=true', 'mia to 0,0']);
    world.calls.length = 0;
    link.update(snapshot({ mia: 'idle', otto: 'working' }));
    expect(world.calls).toEqual(['mia busy=false']);
  });
});
