import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JournalEntry, VillagerProfile } from '@agent-village/protocol';
import { JsonFileVillageStore } from './json-file-village-store.js';

const profile = (id: string, name: string): VillagerProfile => ({
  id,
  name,
  providerId: 'simulated',
  model: 'm',
  trust: 'ask-risky',
  workspaceDir: `/data/villagers/${id}/workspace`,
  createdAt: '2026-12-01T00:00:00.000Z',
  lastActiveAt: '2026-12-01T00:00:00.000Z',
});
const entry = (text: string): JournalEntry => ({ id: text, at: '2026-12-01T00:00:00.000Z', role: 'user', text });

describe('JsonFileVillageStore', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'village-store-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('loads profiles written before chat titles existed', async () => {
    const old = { ...profile('pip', 'Pip'), look: { preset: 'farmer' }, sessionId: 's1' };
    await writeFile(join(dir, 'villagers.json'), JSON.stringify([old]), 'utf8');
    const [loaded] = await new JsonFileVillageStore(dir).loadProfiles();
    expect(loaded).toEqual(old);
    expect(loaded?.chatTitle).toBeUndefined();
  });

  it('keeps a chat title across a save and a load', async () => {
    const store = new JsonFileVillageStore(dir);
    await store.saveProfile({ ...profile('pip', 'Pip'), chatTitle: { text: 'The big refactor', source: 'manual' } });
    expect((await new JsonFileVillageStore(dir).loadProfiles())[0]?.chatTitle).toEqual({ text: 'The big refactor', source: 'manual' });
  });

  it('moves a villager who leaves into the archive: profile and journal kept, nothing deleted', async () => {
    const store = new JsonFileVillageStore(dir);
    await store.saveProfile(profile('mia', 'Mia'));
    await store.saveProfile(profile('otto', 'Otto'));
    await store.appendJournal('mia', [entry('Plant the beans'), entry('Water them')]);
    await store.appendJournal('otto', [entry('Chop wood')]);

    await store.archiveVillager('mia', '2026-12-06T10:00:00.000Z');

    expect((await store.loadProfiles()).map((p) => p.id)).toEqual(['otto']);
    expect(await store.loadJournal('mia')).toEqual([]);
    expect(await store.loadJournal('otto')).toEqual([entry('Chop wood')]);
    expect(await store.loadArchivedVillagers()).toEqual([{ profile: profile('mia', 'Mia'), archivedAt: '2026-12-06T10:00:00.000Z' }]);
    expect(await store.loadArchivedJournal('mia')).toEqual([entry('Plant the beans'), entry('Water them')]);
    const onDisk = await readFile(join(dir, 'archived', 'villagers', 'mia', 'journal.jsonl'), 'utf8');
    expect(onDisk.trim().split('\n')).toHaveLength(2);
  });

  it('archives a villager with no journal, and keeps earlier archives under the same id', async () => {
    const store = new JsonFileVillageStore(dir);
    await store.saveProfile(profile('mia', 'Mia'));
    await store.appendJournal('mia', [entry('First life')]);
    await store.archiveVillager('mia', '2026-12-06T10:00:00.000Z');
    await store.saveProfile(profile('mia', 'Mia again'));
    await store.appendJournal('mia', [entry('Second life')]);
    await store.archiveVillager('mia', '2026-12-07T10:00:00.000Z');
    await store.saveProfile(profile('quiet', 'Quiet'));
    await store.archiveVillager('quiet', '2026-12-07T11:00:00.000Z');

    expect((await store.loadArchivedVillagers()).map((a) => a.profile.name)).toEqual(['Mia', 'Mia again', 'Quiet']);
    expect((await store.loadArchivedJournal('mia')).map((e) => e.text)).toEqual(['First life', 'Second life']);
    expect(await store.loadProfiles()).toEqual([]);
  });

  it('refuses an id that is not a safe path segment', async () => {
    await expect(new JsonFileVillageStore(dir).archiveVillager('../x', '2026-12-06T10:00:00.000Z')).rejects.toThrow('Invalid villager id');
  });
});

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
