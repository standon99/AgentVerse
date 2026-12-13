import { expect, it } from 'vitest';
import { DeviceVillage } from './device-village.js';
import { MemoryTextFiles } from './storage/text-files.js';

const open = (files: MemoryTextFiles, now: () => number = () => Date.now()): Promise<DeviceVillage> =>
  DeviceVillage.open({ files, now, appVersion: '1.0.0', newSeed: () => 7, log: () => undefined, scheduler: { schedule: () => () => undefined } });

it('opens the same village again after the app was ended in the background', async () => {
  const files = new MemoryTextFiles();
  const first = await open(files);
  const before = await first.getWorld();
  const villager = (await first.getSnapshot()).villagers[0]!.profile;
  await first.updateVillager(villager.id, { name: 'Juniper' });
  expect((await first.setGameMode('creative')).ok).toBe(true);
  // The app is never told it is being ended; leaving the screen is the last it hears.
  await first.setViewVisible(false);

  const second = await open(files);
  const after = await second.getWorld();
  expect(after.mode).toBe('creative');
  expect([after.width, after.height]).toEqual([before.width, before.height]);
  const names = (await second.getSnapshot()).villagers.map((v) => v.profile.name);
  expect(names).toHaveLength(8);
  expect(names).toContain('Juniper');
});

it('offers the base maps, and saves a map across restarts', async () => {
  const files = new MemoryTextFiles();
  const first = await open(files);
  const saved = await first.mapCommand({ type: 'save', name: 'Mine' });
  expect(saved.ok && saved.view.base.map((map) => map.name)).toContain('Home town');
  const again = await (await open(files)).getMaps();
  expect(again.ok && again.view.saved.map((map) => map.name)).toEqual(['Mine']);
});

it('says it cannot store keys rather than pretending to', async () => {
  const village = await open(new MemoryTextFiles());
  expect(await village.setApiKey('anthropic', 'not-a-key')).toEqual({ anthropic: false, openai: false, encryptionAvailable: false });
  expect((await village.getSnapshot()).credentials.encryptionAvailable).toBe(false);
});
