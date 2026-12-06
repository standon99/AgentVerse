import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IPC, PUSH_CHANNELS, type AppBridge, type PerformanceMachine } from '@agent-village/protocol';
import { resolveAppPath } from './app-path.js';
import { IpcRouter, toBuildMode, toDirectorCommand, toIntentRequest, toPlacement, toTilePoint } from './ipc-router.js';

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
    );
    router.register();
    const invokes = Object.values(IPC).filter((channel) => !(PUSH_CHANNELS as readonly string[]).includes(channel));
    expect(handled.sort()).toEqual([...invokes].sort());
    expect(handled).toContain(IPC.previewPlacement);
    expect(handled).toContain(IPC.undoEdit);
    expect(PUSH_CHANNELS).toContain(IPC.placeablesChanged);
    router.dispose();
  });
});

describe('IPC argument checks', () => {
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

  it('accepts only known build modes and whole-number tiles', () => {
    expect(toBuildMode('instantly')).toBe('instantly');
    expect(toBuildMode('by-villagers')).toBe('by-villagers');
    expect(() => toBuildMode('now')).toThrow();
    expect(toTilePoint({ x: 4, y: 9, extra: 1 })).toEqual({ x: 4, y: 9 });
    expect(() => toTilePoint({ x: 4 })).toThrow();
    expect(() => toTilePoint('4,9')).toThrow();
  });

  it('accepts only known director commands', () => {
    expect(toDirectorCommand({ type: 'play' })).toEqual({ type: 'play' });
    expect(toDirectorCommand({ type: 'set-brain', brain: { kind: 'local', baseUrl: 'http://localhost:11434/v1', model: 'm', key: 'x' } })).toEqual({
      type: 'set-brain',
      brain: { kind: 'local', baseUrl: 'http://localhost:11434/v1', model: 'm' },
    });
    expect(() => toDirectorCommand({ type: 'delete-everything' })).toThrow();
    expect(() => toDirectorCommand({ type: 'set-cadence', cadenceMs: 'fast' })).toThrow();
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
