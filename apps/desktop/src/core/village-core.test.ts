import { describe, expect, it } from 'vitest';
import type { AgentEventListener, AgentRuntimeApi, CredentialStatus } from '@agent-village/protocol';
import { DirectorService } from './director/director-service.js';
import { PreviewBrainFactory } from './director/brains.js';
import { InMemoryDocumentStore, type Scheduler } from './ports.js';
import { VillageController } from './village-controller.js';
import { VillageCore } from './village-core.js';
import { InMemoryVillageStore } from './village-store.js';
import { WorldService } from './world/world-service.js';

/** Nothing runs: these tests only need villagers to exist. */
const idleRuntime: AgentRuntimeApi = {
  sendPrompt: async () => {},
  resolvePermission: () => {},
  interrupt: async () => {},
  sleep: async () => {},
  isBusy: () => false,
  onEvent: (_listener: AgentEventListener) => () => {},
  dispose: async () => {},
};

/** Timers that never fire on their own; the world is driven by the test. */
const stillTime: Scheduler = { schedule: () => () => {} };

function core() {
  const credentials = {
    status: async (): Promise<CredentialStatus> => ({ hasApiKey: false, encryptionAvailable: true }),
    save: async (): Promise<CredentialStatus> => ({ hasApiKey: true, encryptionAvailable: true }),
    clear: async (): Promise<CredentialStatus> => ({ hasApiKey: false, encryptionAvailable: true }),
  };
  let n = 0;
  const controller = new VillageController({
    store: new InMemoryVillageStore(),
    runtime: idleRuntime,
    credentials,
    workspaces: { provision: async (id) => `/w/${id}` },
    clock: { now: () => new Date('2026-12-06T10:00:00Z') },
    newId: () => `id${++n}`,
    reportError: () => {},
  });
  const world = new WorldService({ store: new InMemoryDocumentStore(), scheduler: stillTime, now: () => 0, newSeed: () => 7, reportError: () => {}, log: () => {} });
  const director = new DirectorService({ store: new InMemoryDocumentStore(), brains: new PreviewBrainFactory(), now: () => 0, scheduler: stillTime, reportError: () => {} });
  return { village: new VillageCore({ controller, world, director }), world };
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
