import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IPC, PUSH_CHANNELS, type AppBridge, type HostUsageSample, type PerformanceMachine } from '@agentverse/protocol';
import { resolveAppPath } from './app-path.js';
import { IpcRouter, toGameMode, toDirectorCommand, toImportRequest, toIntentRequest, toPatch, toPlacement, toTileList, toTilePoint, toTimeOfDayChoice, toWeatherChoice } from './ipc-router.js';
import type { UsageSampler } from './usage/usage-sampler.js';

function fakeUsage(events: string[] = []): UsageSampler {
  return {
    start(listener) {
      events.push('start');
      listener({ cpuPercent: 1, memoryMb: 2, gpuPercent: null, gpuKnown: true });
    },
    stop() {
      events.push('stop');
    },
  };
}

describe('IpcRouter', () => {
  it('answers every invoke channel, including the map editor, and pushes catalogue changes', () => {
    const handled: string[] = [];
    const pushed: string[] = [];
    // A service whose every method does nothing and whose listeners can be subscribed to.
    const service = new Proxy({}, { get: () => () => () => undefined }) as unknown as AppBridge;
    const router = new IpcRouter(
      { handle: (channel) => handled.push(channel), removeHandler: () => undefined },
      service,
      { send: (channel) => pushed.push(channel), isTrusted: () => true },
      service,
      fakeUsage(),
    );
    router.register();
    const invokes = Object.values(IPC).filter((channel) => !(PUSH_CHANNELS as readonly string[]).includes(channel));
    expect(handled.sort()).toEqual([...invokes].sort());
    expect(handled).toContain(IPC.previewPlacement);
    expect(handled).toContain(IPC.undoEdit);
    expect(handled).toContain(IPC.startUsage);
    expect(PUSH_CHANNELS).toContain(IPC.placeablesChanged);
    expect(PUSH_CHANNELS).toContain(IPC.usageSample);
    router.dispose();
  });
});

describe('IPC argument checks', () => {
  it('validates the key provider and sends only credential flags back to the renderer', async () => {
    const handlers = new Map<string, (event: never, ...args: unknown[]) => unknown>();
    const marker = 'fake-' + 'openai-secret';
    const calls: unknown[][] = [];
    const service = new Proxy({
      async setApiKey(provider: unknown, key: unknown) {
        calls.push([provider, key]);
        return { encryptionAvailable: true, anthropic: false, openai: true, key };
      },
    }, { get: (target, property) => Reflect.get(target, property) ?? (() => () => undefined) }) as unknown as AppBridge;
    const router = new IpcRouter(
      { handle: (channel, listener) => { handlers.set(channel, listener); }, removeHandler: () => undefined },
      service,
      { send: () => undefined, isTrusted: () => true },
      service,
      fakeUsage(),
    );
    router.register();
    const save = handlers.get(IPC.setApiKey)!;
    await expect(save({} as never, 'local', marker)).rejects.toThrow('Choose Anthropic or OpenAI.');
    const status = await save({} as never, 'openai', marker);
    expect(calls).toEqual([['openai', marker]]);
    expect(status).toEqual({ encryptionAvailable: true, anthropic: false, openai: true });
    expect(JSON.stringify(status)).not.toContain(marker);
    router.dispose();
  });

  it('accepts the machine report request only from the trusted frame and with no arguments', async () => {
    const handlers = new Map<string, (...args: never[]) => unknown>();
    const service = new Proxy({}, { get: () => () => () => undefined }) as unknown as AppBridge;
    const machine = { onBattery: false, processors: 8, memoryGb: 16 };
    let trusted = false;
    const pushed: unknown[] = [];
    let report: ((value: PerformanceMachine) => void) | undefined;
    const router = new IpcRouter(
      { handle: (channel, listener) => { handlers.set(channel, listener); }, removeHandler: () => undefined },
      service,
      { send: (channel, payload) => { pushed.push({ channel, payload }); }, isTrusted: () => trusted },
      {
        getPerformanceMachine: async () => machine,
        onPerformanceMachine: (listener) => {
          report = listener;
          return () => { report = undefined; };
        },
      },
      fakeUsage(),
    );
    router.register();
    const invoke = handlers.get(IPC.getPerformanceMachine)!;
    const event = {} as never;
    expect(() => invoke(event)).toThrow('untrusted frame');
    trusted = true;
    expect(() => invoke(event, undefined as never)).toThrow('Expected no arguments');
    await expect(invoke(event)).resolves.toEqual(machine);
    const onBattery = { ...machine, onBattery: true };
    report?.(onBattery);
    expect(pushed).toEqual([{ channel: IPC.performanceMachine, payload: onBattery }]);
    router.dispose();
    expect(report).toBeUndefined();
  });

  it('starts and stops usage sampling only from the trusted frame, with no arguments', async () => {
    const handlers = new Map<string, (...args: never[]) => unknown>();
    const service = new Proxy({}, { get: () => () => () => undefined }) as unknown as AppBridge;
    const events: string[] = [];
    const pushed: { channel: string; payload: HostUsageSample }[] = [];
    let trusted = false;
    const router = new IpcRouter(
      { handle: (channel, listener) => { handlers.set(channel, listener); }, removeHandler: () => undefined },
      service,
      { send: (channel, payload) => { pushed.push({ channel, payload: payload as HostUsageSample }); }, isTrusted: () => trusted },
      service,
      fakeUsage(events),
    );
    router.register();
    const start = handlers.get(IPC.startUsage)!;
    const stop = handlers.get(IPC.stopUsage)!;
    const event = {} as never;
    expect(() => start(event)).toThrow('untrusted frame');
    trusted = true;
    await expect(start(event, undefined as never)).rejects.toThrow('Expected no arguments');
    await start(event);
    expect(events).toEqual(['start']);
    expect(pushed).toEqual([{ channel: IPC.usageSample, payload: { cpuPercent: 1, memoryMb: 2, gpuPercent: null, gpuKnown: true } }]);
    await stop(event);
    expect(events).toEqual(['start', 'stop']);
    router.dispose();
    expect(events).toEqual(['start', 'stop', 'stop']);
  });

  it('rebuilds world intents from checked fields only', () => {
    expect(toIntentRequest({ actionId: 'chop_tree', target: { type: 'feature', featureId: 'f3' }, extra: 'x' })).toEqual({
      actionId: 'chop_tree',
      target: { type: 'feature', featureId: 'f3' },
    });
    expect(() => toIntentRequest({ actionId: 'go_to', target: { type: 'tile', x: -1, y: 2 } })).toThrow();
    expect(() => toIntentRequest({ actionId: '' })).toThrow();
    expect(() => toIntentRequest('chop')).toThrow();
  });

  it('rebuilds a placement from checked fields only, whatever the shape', () => {
    expect(toPlacement({ placeable: 'road', from: { x: 1, y: 2, z: 9 }, to: { x: 5, y: 2 }, extra: 'x' })).toEqual({ placeable: 'road', from: { x: 1, y: 2 }, to: { x: 5, y: 2 } });
    expect(toPlacement({ placeable: 'fence', along: [{ x: 1, y: 2, z: 9 }, { x: 2, y: 2 }] })).toEqual({ placeable: 'fence', along: [{ x: 1, y: 2 }, { x: 2, y: 2 }] });
    expect(toPlacement({ placeable: 'farm_plot', at: { x: 3, y: 3 }, size: { w: 4, h: 3 } })).toEqual({ placeable: 'farm_plot', at: { x: 3, y: 3 }, size: { w: 4, h: 3 } });
    expect(toPlacement({ placeable: 'wall', around: { x0: 1, y0: 1, x1: 6, y1: 5 } })).toEqual({ placeable: 'wall', around: { x0: 1, y0: 1, x1: 6, y1: 5 } });
    expect(() => toPlacement({ placeable: '' })).toThrow();
    expect(() => toPlacement({ placeable: 'hut', at: { x: -1, y: 0 } })).toThrow();
    expect(() => toPlacement({ placeable: 'hut', at: { x: 1.5, y: 0 } })).toThrow();
    expect(() => toPlacement({ placeable: 'farm_plot', size: { w: 9999, h: 3 } })).toThrow();
    expect(() => toPlacement({ placeable: 'wall', around: { x0: 1, y0: 1, x1: 'a', y1: 5 } })).toThrow();
    expect(() => toPlacement(null)).toThrow();
    expect(() => toPlacement([])).toThrow();
  });

  it('accepts only the two game modes', () => {
    expect(toGameMode('survival')).toBe('survival');
    expect(toGameMode('creative')).toBe('creative');
    for (const bad of ['instantly', 'by-villagers', 'Survival', '', 1, null, undefined, { mode: 'creative' }]) expect(() => toGameMode(bad)).toThrow();
  });

  it('accepts only whole-number tiles', () => {
    expect(toTilePoint({ x: 4, y: 9, extra: 1 })).toEqual({ x: 4, y: 9 });
    expect(() => toTilePoint({ x: 4 })).toThrow();
    expect(() => toTilePoint('4,9')).toThrow();
  });

  it('accepts only the known weather choices', () => {
    for (const choice of ['automatic', 'clear', 'cloudy', 'rain', 'storm', 'fog']) expect(toWeatherChoice(choice)).toBe(choice);
    for (const bad of ['hail', '', 'Rain', 'automatic ', 4, null, undefined, { weather: 'rain' }]) expect(() => toWeatherChoice(bad)).toThrow();
  });

  it('rebuilds a list of paint tiles from checked tiles only, and caps its length', () => {
    expect(toTileList([{ x: 1, y: 2, extra: 1 }, { x: 3, y: 4 }])).toEqual([{ x: 1, y: 2 }, { x: 3, y: 4 }]);
    expect(toTileList([])).toEqual([]);
    expect(() => toTileList([{ x: 1, y: 2 }, { x: -1, y: 0 }])).toThrow();
    expect(() => toTileList([{ x: 1.5, y: 2 }])).toThrow();
    expect(() => toTileList([{ x: 1 }])).toThrow();
    expect(() => toTileList('1,2')).toThrow();
    expect(() => toTileList({ length: 1 })).toThrow();
    expect(() => toTileList(Array.from({ length: 2001 }, () => ({ x: 0, y: 0 })))).toThrow();
    expect(toTileList(Array.from({ length: 2000 }, () => ({ x: 0, y: 0 })))).toHaveLength(2000);
  });

  it('checks the arguments of the new weather and ground calls before they reach the service', async () => {
    const calls: { name: string; args: unknown[] }[] = [];
    // Methods record their call; the `on...` listeners hand back an unsubscribe function.
    const service = new Proxy(
      {},
      {
        get: (_target, name) =>
          String(name).startsWith('on')
            ? () => () => undefined
            : (...args: unknown[]) => {
                calls.push({ name: String(name), args });
                return Promise.resolve({ ok: true, summary: '' });
              },
      },
    ) as unknown as AppBridge;
    const handlers = new Map<string, (event: never, ...args: unknown[]) => unknown>();
    const router = new IpcRouter(
      { handle: (channel, listener) => handlers.set(channel, listener), removeHandler: () => undefined },
      service,
      { send: () => undefined, isTrusted: () => true },
      service,
      fakeUsage(),
    );
    router.register();
    const call = (channel: string, ...args: unknown[]): unknown => handlers.get(channel)?.(undefined as never, ...args);
    await call(IPC.setWeather, 'storm');
    await call(IPC.setTimeOfDay, 'night');
    await call(IPC.previewGround, 'sand', { x: 1, y: 2, extra: 1 });
    await call(IPC.paintGround, 'sand', [{ x: 1, y: 2 }], true);
    await call(IPC.setGameMode, 'creative');
    await call(IPC.placeThing, { placeable: 'mine', at: { x: 3, y: 4 } }, 'instantly');
    expect(calls).toEqual([
      { name: 'setWeather', args: ['storm'] },
      { name: 'setTimeOfDay', args: ['night'] },
      { name: 'previewGround', args: ['sand', { x: 1, y: 2 }] },
      { name: 'paintGround', args: ['sand', [{ x: 1, y: 2 }], true] },
      { name: 'setGameMode', args: ['creative'] },
      // A leftover build-mode argument from an old view is not passed on: the world's mode decides.
      { name: 'placeThing', args: [{ placeable: 'mine', at: { x: 3, y: 4 } }] },
    ]);
    expect(() => call(IPC.setGameMode, 'peaceful')).toThrow();
    const validCallCount = calls.length;
    expect(() => call(IPC.setWeather, 'hail')).toThrow();
    expect(() => call(IPC.setTimeOfDay, 'noon')).toThrow();
    expect(() => call(IPC.previewGround, '', { x: 1, y: 2 })).toThrow();
    expect(() => call(IPC.previewGround, 'sand', { x: -1, y: 2 })).toThrow();
    expect(() => call(IPC.paintGround, 'sand', [{ x: 1, y: 2 }], 'yes')).toThrow();
    expect(() => call(IPC.paintGround, 'sand', [{ x: 'a', y: 2 }], false)).toThrow();
    expect(calls).toHaveLength(validCallCount);
    router.dispose();
  });

  it('accepts only the exact time of day choices', () => {
    for (const choice of ['automatic', 'dawn', 'day', 'dusk', 'night']) expect(toTimeOfDayChoice(choice)).toBe(choice);
    for (const bad of ['clear', 'noon', 'Night', 'day ', '', null, undefined, 13, { choice: 'night' }]) {
      expect(() => toTimeOfDayChoice(bad)).toThrow(TypeError);
    }
  });

  it('checks the arguments of the share and discard context calls before they reach the service', async () => {
    const calls: { name: string; args: unknown[] }[] = [];
    const service = new Proxy(
      {},
      {
        get: (_target, name) =>
          String(name).startsWith('on')
            ? () => () => undefined
            : (...args: unknown[]) => {
                calls.push({ name: String(name), args });
                return Promise.resolve({ ok: true });
              },
      },
    ) as unknown as AppBridge;
    let trusted = true;
    const handlers = new Map<string, (event: never, ...args: unknown[]) => unknown>();
    const router = new IpcRouter(
      { handle: (channel, listener) => handlers.set(channel, listener), removeHandler: () => undefined },
      service,
      { send: () => undefined, isTrusted: () => trusted },
      service,
      fakeUsage(),
    );
    router.register();
    const call = (channel: string, ...args: unknown[]): unknown => handlers.get(channel)?.(undefined as never, ...args);

    await call(IPC.shareContext, 'mia', 'bram');
    await call(IPC.discardContext, 'bram');
    expect(calls).toEqual([
      { name: 'shareContext', args: ['mia', 'bram'] },
      { name: 'discardContext', args: ['bram'] },
    ]);

    for (const bad of [undefined, null, 4, '', {}, ['mia'], 'x'.repeat(201)]) {
      expect(() => call(IPC.shareContext, bad, 'bram')).toThrow();
      expect(() => call(IPC.shareContext, 'mia', bad)).toThrow();
      expect(() => call(IPC.discardContext, bad)).toThrow();
    }
    expect(() => call(IPC.shareContext, 'mia')).toThrow();
    trusted = false;
    expect(() => call(IPC.shareContext, 'mia', 'bram')).toThrow('untrusted frame');
    expect(() => call(IPC.discardContext, 'bram')).toThrow('untrusted frame');
    expect(calls).toHaveLength(2);
    router.dispose();
  });

  it('checks the arguments of the town register calls before they reach the service', async () => {
    const calls: { name: string; args: unknown[] }[] = [];
    const service = new Proxy(
      {},
      {
        get: (_target, name) =>
          String(name).startsWith('on')
            ? () => () => undefined
            : (...args: unknown[]) => {
                calls.push({ name: String(name), args });
                return Promise.resolve({ ok: true, villagerId: 'v', summary: '' });
              },
      },
    ) as unknown as AppBridge;
    const handlers = new Map<string, (event: never, ...args: unknown[]) => unknown>();
    const router = new IpcRouter(
      { handle: (channel, listener) => handlers.set(channel, listener), removeHandler: () => undefined },
      service,
      { send: () => undefined, isTrusted: () => true },
      service,
      fakeUsage(),
    );
    router.register();
    const call = (channel: string, ...args: unknown[]): unknown => handlers.get(channel)?.(undefined as never, ...args);
    await call(IPC.addVillager);
    await call(IPC.removeVillager, 'mia');
    expect(calls).toEqual([
      { name: 'addVillager', args: [] },
      { name: 'removeVillager', args: ['mia'] },
    ]);
    expect(() => call(IPC.addVillager, 'Mia')).toThrow('Expected no arguments');
    expect(() => call(IPC.removeVillager, '')).toThrow();
    expect(() => call(IPC.removeVillager, 42)).toThrow();
    expect(() => call(IPC.removeVillager, 'x'.repeat(201))).toThrow();
    expect(calls).toHaveLength(2);
    router.dispose();
  });

  it('checks the arguments of the import calls before they reach the service, and never passes a path', async () => {
    const calls: { name: string; args: unknown[] }[] = [];
    const service = new Proxy(
      {},
      {
        get: (_target, name) =>
          String(name).startsWith('on')
            ? () => () => undefined
            : (...args: unknown[]) => {
                calls.push({ name: String(name), args });
                return Promise.resolve({ ok: false, reason: '' });
              },
      },
    ) as unknown as AppBridge;
    let trusted = true;
    const handlers = new Map<string, (event: never, ...args: unknown[]) => unknown>();
    const router = new IpcRouter(
      { handle: (channel, listener) => handlers.set(channel, listener), removeHandler: () => undefined },
      service,
      { send: () => undefined, isTrusted: () => trusted },
      service,
      fakeUsage(),
    );
    router.register();
    const call = (channel: string, ...args: unknown[]): unknown => handlers.get(channel)?.(undefined as never, ...args);
    const session = '6f1c2a10-3b7e-4c55-9d2e-1a8f0b9c4d21';

    await call(IPC.listClaudeCodeSessions);
    await call(IPC.pickClaudeExport);
    await call(IPC.clearClaudeExport);
    await call(IPC.importChat, { source: 'claude-code', sessionId: session, workspace: 'session-folder', path: '/etc/passwd' });
    await call(IPC.importChat, { source: 'claude-ai', conversationId: 'conv-1', file: 'C:\\secret.json' });
    expect(calls).toEqual([
      { name: 'listClaudeCodeSessions', args: [] },
      { name: 'pickClaudeExport', args: [] },
      { name: 'clearClaudeExport', args: [] },
      { name: 'importChat', args: [{ source: 'claude-code', sessionId: session, workspace: 'session-folder' }] },
      { name: 'importChat', args: [{ source: 'claude-ai', conversationId: 'conv-1' }] },
    ]);

    expect(() => call(IPC.listClaudeCodeSessions, '/home/you/.claude')).toThrow('Expected no arguments');
    expect(() => call(IPC.pickClaudeExport, '/downloads/conversations.json')).toThrow('Expected no arguments');
    expect(() => call(IPC.clearClaudeExport, 'extra')).toThrow('Expected no arguments');
    expect(() => call(IPC.importChat)).toThrow();
    expect(() => call(IPC.importChat, { source: 'claude-ai', conversationId: 'c' }, 'extra')).toThrow();
    for (const bad of [
      null,
      'claude-code',
      [],
      { source: 'files', path: '/etc/passwd' },
      { source: 'claude-code', sessionId: '../../.credentials', workspace: 'village' },
      { source: 'claude-code', sessionId: `${session}.jsonl`, workspace: 'village' },
      { source: 'claude-code', sessionId: session },
      { source: 'claude-code', sessionId: session, workspace: '/home/you' },
      { source: 'claude-ai', conversationId: '' },
      { source: 'claude-ai', conversationId: 7 },
      { source: 'claude-ai', conversationId: 'x'.repeat(201) },
    ]) {
      expect(() => call(IPC.importChat, bad), JSON.stringify(bad)).toThrow();
    }
    trusted = false;
    expect(() => call(IPC.listClaudeCodeSessions)).toThrow('untrusted frame');
    expect(() => call(IPC.pickClaudeExport)).toThrow('untrusted frame');
    expect(() => call(IPC.clearClaudeExport)).toThrow('untrusted frame');
    expect(() => call(IPC.importChat, { source: 'claude-ai', conversationId: 'conv-1' })).toThrow('untrusted frame');
    expect(calls).toHaveLength(5);
    router.dispose();
  });

  it('rebuilds an import request from checked fields only', () => {
    const session = '6F1C2A10-3B7E-4C55-9D2E-1A8F0B9C4D21';
    expect(toImportRequest({ source: 'claude-code', sessionId: session, workspace: 'village', extra: 1 })).toEqual({ source: 'claude-code', sessionId: session, workspace: 'village' });
    expect(toImportRequest({ source: 'claude-ai', conversationId: 'abc', sessionId: session })).toEqual({ source: 'claude-ai', conversationId: 'abc' });
    expect(() => toImportRequest(undefined)).toThrow();
  });

  it('rebuilds a villager patch with a look and a chat title from checked fields only', () => {
    expect(toPatch({ look: { preset: 'wizard', parts: ['hat'] }, chatTitle: 'The big refactor', extra: 1 })).toEqual({ look: { preset: 'wizard' }, chatTitle: 'The big refactor' });
    expect(toPatch({ chatTitle: '' })).toEqual({ chatTitle: '' });
    expect(toPatch({ chatTitle: 'y'.repeat(10_000) }).chatTitle).toHaveLength(500);
    for (const look of [{ preset: '../wizard' }, { preset: 'Wizard Hat' }, { preset: '' }, { preset: 7 }, 'wizard', null]) {
      expect(toPatch({ look })).toEqual({});
    }
    expect(toPatch({ chatTitle: 12, providerId: 'mystery', trust: 'all' })).toEqual({});
    expect(() => toPatch(null)).toThrow();
  });

  it('accepts only known director commands', () => {
    expect(toDirectorCommand({ type: 'play' })).toEqual({ type: 'play' });
    expect(toDirectorCommand({ type: 'set-brain', brain: { kind: 'local', baseUrl: 'http://localhost:11434/v1', model: 'm', key: 'x' } })).toEqual({
      type: 'set-brain',
      brain: { kind: 'local', baseUrl: 'http://localhost:11434/v1', model: 'm' },
    });
    expect(() => toDirectorCommand({ type: 'delete-everything' })).toThrow();
    expect(() => toDirectorCommand({ type: 'set-cadence', cadenceMs: 'fast' })).toThrow();
    expect(toDirectorCommand({ type: 'set-cadence', cadenceMs: null })).toEqual({ type: 'set-cadence', cadenceMs: null });
    expect(toDirectorCommand({ type: 'set-cadence', cadenceMs: 30_000 })).toEqual({ type: 'set-cadence', cadenceMs: 30_000 });
  });
});

describe('resolveAppPath', () => {
  const root = resolve('/built/renderer');

  it('maps app URLs to files inside the renderer folder', () => {
    expect(resolveAppPath(root, 'app://village/index.html')).toBe(join(root, 'index.html'));
    expect(resolveAppPath(root, 'app://village/world/features/tree.pine.png')).toBe(join(root, 'world', 'features', 'tree.pine.png'));
  });

  it('refuses paths that leave the folder, other hosts and other schemes', () => {
    // URL parsing already folds dot segments at the root, so these stay inside the folder.
    expect(resolveAppPath(root, 'app://village/../secret.txt')).toBe(join(root, 'secret.txt'));
    expect(resolveAppPath(root, 'app://village/%2e%2e/%2e%2e/secret.txt')).toBe(join(root, 'secret.txt'));
    expect(resolveAppPath(root, 'app://village/..%5c..%5csecret.txt')).toBeUndefined();
    expect(resolveAppPath(root, 'app://elsewhere/index.html')).toBeUndefined();
    expect(resolveAppPath(root, 'file:///etc/passwd')).toBeUndefined();
  });
});
