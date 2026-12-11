import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { World } from '@agentverse/sim';
import { WorldService } from '../core/world/world-service.js';
import { WorldDocumentStore } from './world-document-store.js';
import { DiskMapLibrary } from './disk-map-library.js';

const directories: string[] = [];
afterEach(async () => {
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});

async function folder(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'agentverse-world-test-'));
  directories.push(directory);
  return directory;
}

function service(store: WorldDocumentStore, notices: string[] = [], errors: unknown[] = []): WorldService {
  return new WorldService({
    store, newSeed: () => 3, now: () => 0, scheduler: { schedule: () => () => undefined },
    reportError: (_message, error) => errors.push(error), log: () => undefined,
    recoveryNotice: (message) => notices.push(message),
  });
}

describe('protecting the live world file', () => {
  it.each(['{ torn JSON', '{"format":"foreign","version":1}'])('preserves an unreadable or unrestorable save', async (broken) => {
    const directory = await folder();
    const file = join(directory, 'world.json');
    const notices: string[] = [];
    const errors: unknown[] = [];
    await writeFile(file, broken);
    const world = service(new WorldDocumentStore(file, '2'), notices, errors);
    await world.start();
    await world.stop();
    const aside = (await readdir(directory)).find((name) => name.startsWith('world.json.unreadable-'))!;
    expect(await readFile(join(directory, aside), 'utf8')).toBe(broken);
    expect(notices).toEqual([`The old town could not be opened and was kept at ${join(directory, aside)}.`]);
    expect(errors).toHaveLength(1);
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ seed: 3, width: 72, height: 45 });
    const restarted = service(new WorldDocumentStore(file, '2'), notices, errors);
    await restarted.start();
    await restarted.stop();
    expect(notices).toHaveLength(1);
    expect(await readFile(join(directory, aside), 'utf8')).toBe(broken);
  });

  it('backs up growth even when the writing app version is unchanged', async () => {
    const directory = await folder();
    const file = join(directory, 'world.json');
    const original = JSON.stringify({ ...World.generate({ seed: 1, width: 64, height: 40 }).snapshot(), appVersion: '1' });
    await writeFile(file, original);
    const live = service(new WorldDocumentStore(file, '1'));
    await live.start();
    await live.stop();
    const backup = (await readdir(directory)).find((name) => name.startsWith('world.json.backup-'))!;
    expect(await readFile(join(directory, backup), 'utf8')).toBe(original);
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ expandedFrom: { width: 64, height: 40 } });
  });

  it('keeps the exact original before growing and keeps only the five latest automatic upgrade copies', async () => {
    const directory = await folder();
    const file = join(directory, 'world.json');
    const legacy = JSON.stringify(World.generate({ seed: 1, width: 64, height: 40 }).snapshot());
    await writeFile(file, legacy);
    await writeFile(file + '.unreadable-test', 'keep this forever');
    for (let version = 1; version <= 7; version++) {
      const store = new WorldDocumentStore(file, String(version));
      const live = service(store);
      const original = await readFile(file, 'utf8');
      await live.start();
      await live.stop();
      const files = await readdir(directory);
      const automatic = files.filter((name) => name.startsWith('world.json.backup-'));
      expect(automatic).toHaveLength(Math.min(version, 5));
      const copies = await Promise.all(automatic.map((name) => readFile(join(directory, name), 'utf8')));
      expect(copies).toContain(original);
      if (version === 7) expect(copies).not.toContain(legacy);
      expect(files.some((name) => name.endsWith('.tmp'))).toBe(false);
    }
    expect(await readFile(file + '.unreadable-test', 'utf8')).toBe('keep this forever');
  });

  it('keeps unsafe display names inside a single map file and preserves the map across restarts', async () => {
    const directory = await folder();
    const report = (): never => { throw new Error('The saved map did not load'); };
    const library = new DiskMapLibrary(join(directory, 'maps'), report);
    const map = World.generate({ seed: 'File', mode: 'creative' }).snapshotMap();
    const entry = {
      id: 'abcdef01-1234-4321-aaaa-1234567890ab', name: '../CON: My town', map,
      savedAt: 1, automatic: false, width: map.width, height: map.height, seed: 'File', buildings: 0,
    };
    await library.write(entry);
    expect(await readdir(join(directory, 'maps'))).toEqual([entry.id + '.json']);
    const reopened = new DiskMapLibrary(join(directory, 'maps'), report);
    expect(await reopened.list()).toEqual([entry]);
    await reopened.delete(entry.id);
    expect(await reopened.list()).toEqual([]);
  });
});
