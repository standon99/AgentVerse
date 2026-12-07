import { describe, expect, it } from 'vitest';
import { IPC, PUSH_CHANNELS, type AppBridge } from '@agentverse/protocol';
import { IpcRouter, toPatch } from './ipc-router.js';
import { toLibraryCommand } from './library-ipc.js';

describe('library IPC checks', () => {
  it('rebuilds a library command from checked fields only', () => {
    expect(toLibraryCommand({ type: 'add', text: 'The well is dry.', authorId: 'mia' })).toEqual({ type: 'add', text: 'The well is dry.' });
    expect(toLibraryCommand({ type: 'add', text: 'x'.repeat(5000) })).toEqual({ type: 'add', text: 'x'.repeat(2000) });
    expect(toLibraryCommand({ type: 'remove', id: 'fact-1', extra: 1 })).toEqual({ type: 'remove', id: 'fact-1' });
    expect(toLibraryCommand({ type: 'clear' })).toEqual({ type: 'clear' });
    for (const bad of [null, [], 'add', { type: 'add' }, { type: 'add', text: 7 }, { type: 'remove', id: '' }, { type: 'remove', id: 'x'.repeat(201) }, { type: 'burn' }]) {
      expect(() => toLibraryCommand(bad), JSON.stringify(bad)).toThrow();
    }
  });

  it('carries the "Share library facts" switch in a villager patch only as true or false', () => {
    expect(toPatch({ sharesLibrary: true })).toEqual({ sharesLibrary: true });
    expect(toPatch({ sharesLibrary: false, name: 'Mia' })).toEqual({ sharesLibrary: false, name: 'Mia' });
    expect(toPatch({ sharesLibrary: 'yes' })).toEqual({});
    expect(toPatch({ sharesLibrary: 1 })).toEqual({});
  });

  it('answers the library channels after checking their arguments, and pushes library updates', async () => {
    const calls: { name: string; args: unknown[] }[] = [];
    const listeners: ((update: unknown) => void)[] = [];
    const service = new Proxy(
      {},
      {
        get: (_target, name) =>
          name === 'onLibraryUpdate'
            ? (listener: (update: unknown) => void) => {
                listeners.push(listener);
                return () => undefined;
              }
            : String(name).startsWith('on')
              ? () => () => undefined
              : (...args: unknown[]) => {
                  calls.push({ name: String(name), args });
                  return Promise.resolve({ view: {} });
                },
      },
    ) as unknown as AppBridge;
    const handlers = new Map<string, (event: never, ...args: unknown[]) => unknown>();
    const pushed: string[] = [];
    const router = new IpcRouter(
      { handle: (channel, listener) => handlers.set(channel, listener), removeHandler: () => undefined },
      service,
      { send: (channel) => pushed.push(channel), isTrusted: () => true },
      service,
      { start: () => undefined, stop: () => undefined },
    );
    router.register();
    const call = (channel: string, ...args: unknown[]): unknown => handlers.get(channel)?.(undefined as never, ...args);
    await call(IPC.getLibrary);
    await call(IPC.libraryCommand, { type: 'remove', id: 'fact-1', path: '/etc' });
    expect(calls).toEqual([
      { name: 'getLibrary', args: [] },
      { name: 'libraryCommand', args: [{ type: 'remove', id: 'fact-1' }] },
    ]);
    expect(() => call(IPC.getLibrary, 'extra')).toThrow('Expected no arguments');
    expect(() => call(IPC.libraryCommand)).toThrow();
    expect(() => call(IPC.libraryCommand, { type: 'clear' }, 'extra')).toThrow();
    expect(() => call(IPC.libraryCommand, { type: 'nope' })).toThrow();
    expect(calls).toHaveLength(2);
    listeners.forEach((listener) => listener({ view: {} }));
    expect(pushed).toEqual([IPC.libraryUpdate]);
    expect(PUSH_CHANNELS).toContain(IPC.libraryUpdate);
    router.dispose();
  });
});
