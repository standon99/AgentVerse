import type { JournalEntry, VillagerProfile } from '@agentverse/protocol';
import { SNAPSHOT_VERSION } from '@agentverse/sim';
import { describe, expect, it, vi } from 'vitest';
import { FileDocumentStore, WorldFileStore } from './document-stores.js';
import { MemoryTextFiles } from './text-files.js';
import { FileVillageStore } from './village-files.js';

const names = (files: MemoryTextFiles, part: string): string[] => [...files.files.keys()].filter((name) => name.includes(part));

describe('FileDocumentStore', () => {
  it('reads back what was saved, and nothing when there is no file', async () => {
    const store = new FileDocumentStore(new MemoryTextFiles(), 'director.json', vi.fn());
    expect(await store.load()).toBeUndefined();
    await store.save({ on: true });
    expect(await store.load()).toEqual({ on: true });
  });

  it('keeps a damaged file aside and starts fresh', async () => {
    const files = new MemoryTextFiles();
    const reportError = vi.fn();
    await files.write('library.json', '{"half');
    expect(await new FileDocumentStore(files, 'library.json', reportError).load()).toBeUndefined();
    expect(files.files.get(names(files, 'unreadable')[0]!)).toBe('{"half');
    expect(files.files.has('library.json')).toBe(false);
    expect(reportError).toHaveBeenCalledOnce();
  });
});

describe('WorldFileStore', () => {
  const saved = (appVersion: string, extra = {}): string => JSON.stringify({ version: SNAPSHOT_VERSION, appVersion, ...extra });

  it('copies the save from before an upgrade once, then keeps writing over the live one', async () => {
    const files = new MemoryTextFiles();
    await files.write('world.json', saved('1.0.0', { town: 'old' }));
    const store = new WorldFileStore(files, 'world.json', '1.1.0');
    await store.load();
    await store.save({ version: SNAPSHOT_VERSION, town: 'new' });
    await store.save({ version: SNAPSHOT_VERSION, town: 'newer' });
    const backups = names(files, 'backup');
    expect(backups).toHaveLength(1);
    expect(files.files.get(backups[0]!)).toBe(saved('1.0.0', { town: 'old' }));
    expect(await store.load()).toMatchObject({ town: 'newer', appVersion: '1.1.0' });
  });

  it('makes no copy for the same version, and one when the world was migrated', async () => {
    const files = new MemoryTextFiles();
    await files.write('world.json', saved('1.0.0'));
    const store = new WorldFileStore(files, 'world.json', '1.0.0');
    await store.load();
    await store.save({ version: SNAPSHOT_VERSION });
    expect(names(files, 'backup')).toEqual([]);
    store.keepOriginal();
    await store.save({ version: SNAPSHOT_VERSION });
    expect(names(files, 'backup')).toHaveLength(1);
  });

  it('keeps only the newest five copies', async () => {
    const files = new MemoryTextFiles();
    for (let year = 2001; year <= 2006; year++) await files.write(`world.json.backup-${year}`, 'old');
    await files.write('world.json', saved('1.0.0'));
    const store = new WorldFileStore(files, 'world.json', '2.0.0');
    await store.load();
    await store.save({});
    expect(names(files, 'backup')).toHaveLength(5);
    expect(files.files.has('world.json.backup-2001')).toBe(false);
    expect(files.files.has('world.json.backup-2006')).toBe(true);
  });
});

describe('FileVillageStore', () => {
  const profile = (id: string): VillagerProfile => ({ id, name: id }) as VillagerProfile;
  const entry = (id: string): JournalEntry => ({ id, at: '2026-01-01T00:00:00Z', role: 'user', text: id });

  it('loses nobody when several villagers are saved at once', async () => {
    const store = new FileVillageStore(new MemoryTextFiles());
    await Promise.all(['a', 'b', 'c', 'd'].map((id) => store.saveProfile(profile(id))));
    expect((await store.loadProfiles()).map((p) => p.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('archives a villager with its journal, and deletes nothing', async () => {
    const files = new MemoryTextFiles();
    const store = new FileVillageStore(files);
    await store.saveProfile(profile('mia'));
    await store.appendJournal('mia', [entry('1'), entry('2')]);
    await store.archiveVillager('mia', '2026-02-02T00:00:00Z');
    expect(await store.loadProfiles()).toEqual([]);
    expect(await store.loadJournal('mia')).toEqual([]);
    expect(await store.loadArchivedVillagers()).toMatchObject([{ profile: { id: 'mia' } }]);
    expect(files.files.get('archived/villagers/mia/journal.jsonl')?.trim().split('\n')).toHaveLength(2);
  });

  it('a torn last line costs one entry, and an id is never a path', async () => {
    const files = new MemoryTextFiles();
    const store = new FileVillageStore(files);
    await store.appendJournal('mia', [entry('1')]);
    await files.append('villagers/mia/journal.jsonl', '{"id":"2","te');
    expect((await store.loadJournal('mia')).map((e) => e.id)).toEqual(['1']);
    await expect(store.loadJournal('../x')).rejects.toThrow('Invalid villager id');
  });
});
