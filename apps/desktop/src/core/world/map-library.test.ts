import { describe, expect, it } from 'vitest';
import type { MapCommand, MapsView } from '@agentverse/protocol';
import { World } from '@agentverse/sim';
import { InMemoryDocumentStore } from '../ports.js';
import { EditorService } from './editor-service.js';
import { MapLibrary, MemoryMapLibrary } from './map-library.js';
import { WorldService } from './world-service.js';

async function setup() {
  const world = new WorldService({
    store: new InMemoryDocumentStore(), newSeed: () => 3, now: () => 0,
    scheduler: { schedule: () => () => undefined }, reportError: () => undefined, log: () => undefined,
  });
  await world.start();
  const store = new MemoryMapLibrary();
  let file: string | undefined;
  let time = 1;
  let id = 1;
  const maps = new MapLibrary(world, store, {
    open: async () => file,
    save: async (_name, text) => { file = text; return true; },
  }, () => time++, () => String(id++));
  return { world, store, maps, setFile: (text: string) => { file = text; } };
}

async function check(maps: MapLibrary, command?: MapCommand): Promise<MapsView> {
  const reply = await maps.request(command);
  if (!reply.ok) throw new Error(reply.reason);
  return reply.view;
}

describe('named maps', () => {
  it('saves, refuses name clashes, replaces by consent, renames, exports, imports and deletes', async () => {
    const { world, maps, store } = await setup();
    const name = '../CON: ~/Town';
    const original = world.world.snapshotMap();
    const saved = (await check(maps, { type: 'save', name })).saved[0]!;
    expect(saved).toMatchObject({ name, width: 72, height: 45, seed: '3' });
    expect(await maps.request({ type: 'save', name: '  ../con: ~/town ' })).toMatchObject({ ok: false });
    await check(maps, { type: 'save', name, replace: true });
    expect((await store.list()).map(({ id }) => id)).toEqual([saved.id]);
    await check(maps, { type: 'rename', id: saved.id, name: 'Home' });
    await check(maps, { type: 'export', id: saved.id });
    await check(maps, { type: 'generate', seed: 'New' });
    expect(world.world.seed).toBe('New');
    await check(maps, { type: 'import' });
    expect(world.world.snapshotMap()).toEqual(original);
    expect((await check(maps, { type: 'load', id: saved.id })).current.name).toBe('Home');
    expect((await check(maps, { type: 'delete', id: saved.id })).saved.some(({ id }) => id === saved.id)).toBe(false);
  });

  it.each(['{', '{"format":"foreign"}', '{"format":"agentverse/map","version":99}', '{"format":"agentverse/map","version":1}'])(
    'refuses damaged, foreign and newer imports without touching the live map or the library', async (file) => {
      const { world, maps, store, setFile } = await setup();
      const before = world.world;
      setFile(file);
      expect(await maps.request({ type: 'import' })).toMatchObject({ ok: false, reason: expect.any(String) });
      expect(world.world).toBe(before);
      expect(await store.list()).toEqual([]);
    },
  );

  it('backs up each destructive action, keeps villagers and the newest five backup maps, and resets editor undo', async () => {
    const { world, maps, store, setFile } = await setup();
    const editor = new EditorService(world);
    const people = world.inhabitants();
    world.setGameMode('creative');
    const start = world.world.snapshot().start;
    expect(editor.paintGround('sand', [start], false).ok).toBe(true);
    const original = world.world.snapshotMap();
    const saved = (await check(maps, { type: 'save', name: 'Home' })).saved[0]!;
    setFile(JSON.stringify(World.generate({ seed: 'Imported' }).snapshotMap()));
    const commands = [
      ['wiping', { type: 'wipe' }],
      ['generating', { type: 'generate', seed: 'Next' }],
      ['importing', { type: 'import' }],
      ['loading', { type: 'load', id: saved.id }],
      ['wiping', { type: 'wipe' }],
      ['generating', { type: 'generate', seed: 'Latest' }],
    ] as const;
    for (const [action, command] of commands) {
      const before = world.world.snapshotMap();
      const view = await check(maps, command);
      expect(view.saved[0]?.name).toMatch(new RegExp('^Before ' + action));
      expect((await store.list()).find(({ id }) => id === view.saved[0]?.id)?.map).toEqual(before);
      expect(world.inhabitants()).toEqual(people);
    }
    expect(editor.undo()).toMatchObject({ ok: false });
    expect((await store.list()).filter(({ automatic }) => automatic)).toHaveLength(5);
    expect((await store.list()).find(({ id }) => id === saved.id)?.map).toEqual(original);
  });
});
