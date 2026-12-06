import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveAppPath } from './app-path.js';
import { toDirectorCommand, toIntentRequest } from './ipc-router.js';

describe('IPC argument checks', () => {
  it('rebuilds world intents from checked fields only', () => {
    expect(toIntentRequest({ actionId: 'chop_tree', target: { type: 'feature', featureId: 'f3' }, extra: 'x' })).toEqual({
      actionId: 'chop_tree',
      target: { type: 'feature', featureId: 'f3' },
    });
    expect(() => toIntentRequest({ actionId: 'go_to', target: { type: 'tile', x: -1, y: 2 } })).toThrow();
    expect(() => toIntentRequest({ actionId: '' })).toThrow();
    expect(() => toIntentRequest('chop')).toThrow();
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
