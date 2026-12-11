import { describe, expect, it } from 'vitest';
import type { AgentEvent, AgentEventListener, AgentRuntimeApi, CredentialStatus } from '@agentverse/protocol';
import type { SimEvent } from '@agentverse/sim';
import { DirectorService } from './director/director-service.js';
import { PreviewBrainFactory } from './director/brains.js';
import { InMemoryDocumentStore, type Scheduler } from './ports.js';
import { VILLAGER_DEFAULTS, VillageController } from './village-controller.js';
import { VillageCore } from './village-core.js';
import { InMemoryVillageStore } from './village-store.js';
import { WorldService } from './world/world-service.js';

/** Nothing runs on its own: these tests only need villagers to exist, and say when a turn starts. */
function quietRuntime() {
  const listeners = new Set<AgentEventListener>();
  const runtime: AgentRuntimeApi = {
    sendPrompt: async () => {},
    resolvePermission: () => {},
    interrupt: async () => {},
    sleep: async () => {},
    isBusy: () => false,
    onEvent: (listener: AgentEventListener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: async () => {},
  };
  return { runtime, emit: (event: AgentEvent) => listeners.forEach((listener) => listener(event)) };
}

/** Timers that never fire on their own; the world is driven by the test. */
const stillTime: Scheduler = { schedule: () => () => {} };

function core(population = 8) {
  const credentials = {
    status: async (): Promise<CredentialStatus> => ({ anthropic: false, openai: false, encryptionAvailable: true }),
    save: async (): Promise<CredentialStatus> => ({ anthropic: true, openai: false, encryptionAvailable: true }),
    clear: async (): Promise<CredentialStatus> => ({ anthropic: false, openai: false, encryptionAvailable: true }),
  };
  let n = 0;
  const store = new InMemoryVillageStore();
  const { runtime, emit } = quietRuntime();
  const controller = new VillageController({
    store,
    runtime,
    credentials,
    workspaces: { provision: async (id) => `/w/${id}` },
    clock: { now: () => new Date('2026-12-06T10:00:00Z') },
    newId: () => `id${++n}`,
    reportError: () => {},
  });
  const world = new WorldService({ store: new InMemoryDocumentStore(), scheduler: stillTime, now: () => 0, newSeed: () => 7, reportError: () => {}, log: () => {}, options: { population } });
  const director = new DirectorService({ store: new InMemoryDocumentStore(), brains: new PreviewBrainFactory(), now: () => 0, scheduler: stillTime, reportError: () => {} });
  return { village: new VillageCore({ controller, world, director }), world, store, emit, controller };
}

describe('VillageCore', () => {
  it('renames the villager in the world when its name is changed in settings', async () => {
    const { village, world } = core();
    await village.start();
    const id = world.inhabitants()[0]?.id ?? '';
    await village.updateVillager(id, { name: '  Mighty   Mia ' });
    expect(world.world.villager(id)?.name).toBe('Mighty Mia');
    expect((await village.getSnapshot()).villagers.find((v) => v.profile.id === id)?.profile.name).toBe('Mighty Mia');
  });

  it('picks a villager up and puts it down through the bridge', async () => {
    const { village, world } = core();
    await village.start();
    const id = world.inhabitants()[0]?.id ?? '';
    expect(await village.pickUpVillager(id)).toMatchObject({ ok: true });
    expect(world.world.villager(id)?.busy).not.toBeNull();
    const reply = await village.dropVillager(id, null);
    expect(reply.outcome).toBe('returned');
    expect(world.world.villager(id)?.busy).toBeNull();
  });
});

describe('VillageCore: the town register', () => {
  it('adds a villager with the next unused name and an unworn look, in the world and with a profile', async () => {
    const { village, world, store } = core();
    await village.start();
    const before = (await village.getSnapshot()).villagers;
    expect(before.map((v) => v.profile.name)).toEqual(['Mia', 'Otto', 'Lena', 'Bram', 'Ivy', 'Finn', 'Rosa', 'Theo']);
    const reply = await village.addVillager();
    expect(reply).toEqual({ ok: true, villagerId: expect.any(String), summary: 'Nell moved into the village.' });
    if (!reply.ok) return;
    const view = (await village.getSnapshot()).villagers.find((v) => v.profile.id === reply.villagerId);
    expect(view?.profile).toMatchObject({ name: 'Nell', ...VILLAGER_DEFAULTS });
    expect(before.map((v) => v.profile.look?.preset)).not.toContain(view?.profile.look?.preset);
    expect(world.inhabitants()).toContainEqual({ id: reply.villagerId, name: 'Nell' });
    const placed = world.world.villager(reply.villagerId)!;
    const others = world.world.villagers().filter((v) => v.id !== reply.villagerId);
    expect(others.some((v) => v.x === placed.x && v.y === placed.y)).toBe(false);
    expect(world.world.map.waterAt(placed.x, placed.y)).toBe(0);
    await village.stop();
    expect((await store.loadProfiles()).map((p) => p.id)).toContain(reply.villagerId);
  });

  it('refuses plainly once 24 villagers live in the village', async () => {
    const { village, world } = core();
    await village.start();
    for (let i = 8; i < 24; i++) expect(await village.addVillager()).toMatchObject({ ok: true });
    const refused = await village.addVillager();
    expect(refused).toEqual({ ok: false, reason: 'The village is full: at most 24 villagers live here.' });
    expect(world.inhabitants()).toHaveLength(24);
    expect((await village.getSnapshot()).villagers).toHaveLength(24);
    expect(new Set(world.inhabitants().map((i) => i.name)).size).toBe(24);
  });

  it('refuses to remove a villager whose agent is mid-turn, and changes nothing', async () => {
    const { village, world, store, emit } = core();
    await village.start();
    const id = world.inhabitants()[0]!.id;
    emit({ type: 'turn-started', villagerId: id });
    const reply = await village.removeVillager(id);
    expect(reply.ok).toBe(false);
    expect(!reply.ok && reply.reason).toContain('middle of a task');
    expect(world.world.villager(id)).toBeDefined();
    expect((await village.getSnapshot()).villagers.map((v) => v.profile.id)).toContain(id);
    expect(await store.loadArchivedVillagers()).toEqual([]);
  });

  it('refuses to remove the last villager', async () => {
    const { village, world } = core(1);
    await village.start();
    const id = world.inhabitants()[0]!.id;
    const reply = await village.removeVillager(id);
    expect(reply).toEqual({ ok: false, reason: 'Mia is the last villager, and the village needs someone to talk to.' });
    expect(world.inhabitants()).toHaveLength(1);
  });

  it('removes a villager from the world, cancelling its task, and archives its profile and journal', async () => {
    const { village, world, store } = core();
    await village.start();
    const id = world.inhabitants()[0]!.id;
    await village.sendPrompt(id, 'Count the sheep');
    expect(world.submit({ villagerId: id, actionId: 'rest' })).toMatchObject({ accepted: true });
    const events: SimEvent[] = [];
    world.onSimEvent((event) => events.push(event));

    const reply = await village.removeVillager(id);
    expect(reply).toEqual({ ok: true, villagerId: id, summary: 'Mia left the village. The conversation is archived.' });
    expect(events).toContainEqual(expect.objectContaining({ type: 'taskEnded', villagerId: id, outcome: 'cancelled' }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'villagerRemoved', villagerId: id }));
    expect(world.world.villager(id)).toBeUndefined();
    expect((await village.getSnapshot()).villagers.map((v) => v.profile.id)).not.toContain(id);
    expect((await store.loadProfiles()).map((p) => p.id)).not.toContain(id);
    expect((await store.loadArchivedVillagers()).map((a) => a.profile.id)).toEqual([id]);
    expect((await store.loadArchivedJournal(id)).map((e) => e.text)).toEqual(['Count the sheep']);
    // Mia's name is free again for the next newcomer.
    expect(await village.addVillager()).toMatchObject({ ok: true, summary: 'Mia moved into the village.' });
  });
});
