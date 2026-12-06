import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { VillagerProfile } from '@agent-village/protocol';
import { JsonFileVillageStore } from './json-file-village-store.js';

it('loads profiles written before local settings and profiles with a saved local address', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'village-profiles-'));
  try {
    const original: VillagerProfile = {
      id: 'pip', name: 'Pip', providerId: 'simulated', model: 'none', trust: 'ask-always',
      workspaceDir: directory, createdAt: '', lastActiveAt: '',
    };
    await writeFile(join(directory, 'villagers.json'), JSON.stringify([original]), 'utf8');
    expect(await new JsonFileVillageStore(directory).loadProfiles()).toEqual([original]);

    const local: VillagerProfile = {
      ...original, id: 'ada', name: 'Ada', providerId: 'local', model: 'model',
      local: { baseUrl: 'http://localhost:1234/v1' }, sessionId: 'local-existing',
    };
    await new JsonFileVillageStore(directory).saveProfile(local);
    expect(await new JsonFileVillageStore(directory).loadProfiles()).toEqual([original, local]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
