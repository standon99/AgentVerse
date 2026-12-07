import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, relative, resolve, win32 } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { relocatedWorkspaceDir, resolveDataFolder } from './data-folder.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function appData(): string {
  const dir = mkdtempSync(join(tmpdir(), 'agentverse-data-'));
  roots.push(dir);
  return dir;
}

function filesUnder(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string): void => {
    for (const name of readdirSync(current)) {
      const abs = join(current, name);
      if (statSync(abs).isDirectory()) walk(abs);
      else out[relative(dir, abs)] = readFileSync(abs, 'utf8');
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

function writeAt(dir: string, name: string, contents: string): void {
  const abs = join(dir, name);
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, contents);
}

describe('relocatedWorkspaceDir', () => {
  it('rewrites a path inside the earlier folder, including the folder itself, on POSIX', () => {
    const earlier = '/data/Agent Village';
    const current = '/data/AgentVerse';
    expect(relocatedWorkspaceDir(earlier, earlier, current, posix)).toBe(current);
    expect(relocatedWorkspaceDir(`${earlier}/villagers/pip/workspace`, earlier, current, posix)).toBe(
      '/data/AgentVerse/villagers/pip/workspace',
    );
  });

  it('leaves a sibling and a different-case path alone on POSIX', () => {
    const earlier = '/data/Agent Village';
    const current = '/data/AgentVerse';
    expect(relocatedWorkspaceDir('/data/Agent Village 2/workspace', earlier, current, posix)).toBe('/data/Agent Village 2/workspace');
    expect(relocatedWorkspaceDir('/data/Agent Villagers/workspace', earlier, current, posix)).toBe('/data/Agent Villagers/workspace');
    expect(relocatedWorkspaceDir('/data/agent village/ws', earlier, current, posix)).toBe('/data/agent village/ws');
    expect(relocatedWorkspaceDir('/home/me/garden', earlier, current, posix)).toBe('/home/me/garden');
  });

  it('rewrites case-insensitively on Windows and still skips siblings', () => {
    const earlier = 'C:\\Data\\Agent Village';
    const current = 'C:\\Data\\AgentVerse';
    expect(relocatedWorkspaceDir('c:\\data\\agent village', earlier, current, win32)).toBe(current);
    expect(relocatedWorkspaceDir('c:\\data\\agent village\\villagers\\Pip\\workspace', earlier, current, win32)).toBe(
      'C:\\Data\\AgentVerse\\villagers\\Pip\\workspace',
    );
    expect(relocatedWorkspaceDir('C:\\Data\\Agent Village 2\\workspace', earlier, current, win32)).toBe('C:\\Data\\Agent Village 2\\workspace');
    expect(relocatedWorkspaceDir('C:\\Data\\Agent Villagers\\workspace', earlier, current, win32)).toBe('C:\\Data\\Agent Villagers\\workspace');
    const outside = 'D:\\projects\\garden';
    expect(relocatedWorkspaceDir(outside, earlier, current, win32)).toBe(outside);
  });
});

describe('resolveDataFolder', () => {
  it('lets an override win and touches nothing, even when an earlier folder exists', () => {
    const root = appData();
    const earlier = join(root, 'Agent Village');
    const current = join(root, 'AgentVerse');
    writeAt(earlier, 'villagers.json', '[{"id":"pip"}]\n');
    writeAt(earlier, join('villagers', 'pip', 'journal.jsonl'), 'kept\n');
    writeAt(current, 'marker.txt', 'current\n');
    const beforeEarlier = filesUnder(earlier);
    const beforeCurrent = filesUnder(current);
    const override = join(root, 'portable');
    const logs: string[] = [];
    const result = resolveDataFolder({ appDataDir: root, override, log: (message) => logs.push(message) });
    expect(result).toBe(resolve(override));
    expect(existsSync(override)).toBe(false);
    expect(existsSync(current)).toBe(true);
    expect(filesUnder(earlier)).toEqual(beforeEarlier);
    expect(filesUnder(current)).toEqual(beforeCurrent);
    expect(logs).toEqual([]);
  });

  it('treats an empty override as unset', () => {
    const root = appData();
    const result = resolveDataFolder({ appDataDir: root, override: '' });
    expect(result).toBe(join(root, 'AgentVerse'));
    expect(readdirSync(root)).toEqual([]);
  });

  it('returns the current folder on a fresh machine and creates nothing', () => {
    const root = appData();
    const logs: string[] = [];
    const result = resolveDataFolder({ appDataDir: root, override: undefined, log: (message) => logs.push(message) });
    expect(result).toBe(join(root, 'AgentVerse'));
    expect(existsSync(result)).toBe(false);
    expect(existsSync(join(root, 'Agent Village'))).toBe(false);
    expect(readdirSync(root)).toEqual([]);
    expect(logs).toEqual([]);
  });

  it('leaves an earlier folder that holds no village where it is', () => {
    const root = appData();
    const earlier = join(root, 'Agent Village');
    writeAt(earlier, 'notes.txt', 'not a village\n');
    const result = resolveDataFolder({ appDataDir: root, override: undefined });
    expect(result).toBe(join(root, 'AgentVerse'));
    expect(existsSync(result)).toBe(false);
    expect(readFileSync(join(earlier, 'notes.txt'), 'utf8')).toBe('not a village\n');
  });

  it('renames an earlier folder that holds a village, carrying every file', () => {
    const root = appData();
    const earlier = join(root, 'Agent Village');
    const current = join(root, 'AgentVerse');
    writeAt(earlier, 'villagers.json', '[]\n');
    writeAt(earlier, 'world.json', '{"seed":3}\n');
    writeAt(earlier, join('villagers', 'pip', 'journal.jsonl'), 'one\n');
    writeAt(earlier, join('villagers', 'pip', 'workspace', 'note.txt'), 'hello\n');
    writeAt(earlier, 'my notes.txt', 'key\n');
    const before = filesUnder(earlier);
    const result = resolveDataFolder({ appDataDir: root, override: undefined });
    expect(result).toBe(current);
    expect(existsSync(earlier)).toBe(false);
    expect(filesUnder(current)).toEqual(before);
  });

  it('rewrites workspace paths inside the earlier folder, forgets their Claude sessions and leaves the rest', () => {
    const root = appData();
    const earlier = join(root, 'Agent Village');
    const current = join(root, 'AgentVerse');
    const inside = join(earlier, 'villagers', 'pip', 'workspace');
    const outside = join(root, 'projects', 'garden');
    const sibling = join(root, 'Agent Village 2', 'workspace');
    const profiles = [
      {
        id: 'pip',
        name: 'Pip',
        providerId: 'claude',
        model: 'claude-opus-5-5',
        trust: 'ask-risky',
        look: { preset: 'farmer' },
        workspaceDir: inside,
        sessionId: '11111111-1111-4111-8111-111111111111',
        chatTitle: { text: 'The beans', source: 'manual' },
        pendingContext: [{ fromId: 'ada', fromName: 'Ada', title: 'Beans', text: 'Water them.', sharedAt: '2026-12-01T00:00:00.000Z' }],
        createdAt: '2026-12-01T00:00:00.000Z',
        lastActiveAt: '2026-12-02T00:00:00.000Z',
        kept: true,
      },
      {
        id: 'ada',
        name: 'Ada',
        providerId: 'simulated',
        model: 'm',
        trust: 'ask-always',
        workspaceDir: outside,
        createdAt: '2026-12-01T00:00:00.000Z',
        lastActiveAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'ned',
        name: 'Ned',
        providerId: 'local',
        model: 'village-model',
        trust: 'free-rein',
        local: { baseUrl: 'http://localhost:1234/v1' },
        workspaceDir: sibling,
        createdAt: '2026-12-01T00:00:00.000Z',
        lastActiveAt: '2026-12-01T00:00:00.000Z',
      },
    ];
    writeAt(earlier, 'villagers.json', `${JSON.stringify(profiles, null, 2)}\n`);
    writeAt(earlier, join('villagers', 'pip', 'journal.jsonl'), 'journal\n');
    const result = resolveDataFolder({ appDataDir: root, override: undefined });
    expect(result).toBe(current);
    // Pip's Claude session ran in the old path and cannot be resumed from the new one, so its id goes.
    const { sessionId: _unresumable, ...pip } = profiles[0]!;
    const expected = [{ ...pip, workspaceDir: join(current, 'villagers', 'pip', 'workspace') }, profiles[1], profiles[2]];
    const text = readFileSync(join(current, 'villagers.json'), 'utf8');
    expect(JSON.parse(text)).toEqual(expected);
    expect(text).toBe(`${JSON.stringify(expected, null, 2)}\n`);
    expect(readFileSync(join(current, 'villagers', 'pip', 'journal.jsonl'), 'utf8')).toBe('journal\n');
    expect(existsSync(`${join(current, 'villagers.json')}.tmp`)).toBe(false);
  });

  it('removes an empty current folder and then carries the earlier village over', () => {
    const root = appData();
    const earlier = join(root, 'Agent Village');
    const current = join(root, 'AgentVerse');
    mkdirSync(current);
    writeAt(earlier, 'world.json', '{"seed":1}\n');
    const logs: string[] = [];
    const result = resolveDataFolder({ appDataDir: root, override: undefined, log: (message) => logs.push(message) });
    expect(result).toBe(current);
    expect(existsSync(earlier)).toBe(false);
    expect(readFileSync(join(current, 'world.json'), 'utf8')).toBe('{"seed":1}\n');
    expect(logs).toEqual([]);
  });

  it('keeps the current folder when it already holds a village and leaves the earlier one', () => {
    const root = appData();
    const earlier = join(root, 'Agent Village');
    const current = join(root, 'AgentVerse');
    writeAt(earlier, 'villagers.json', '[{"id":"old"}]\n');
    writeAt(earlier, 'world.json', '{"from":"earlier"}\n');
    writeAt(current, 'villagers.json', '[{"id":"new"}]\n');
    const result = resolveDataFolder({ appDataDir: root, override: undefined });
    expect(result).toBe(current);
    expect(readFileSync(join(earlier, 'villagers.json'), 'utf8')).toBe('[{"id":"old"}]\n');
    expect(readFileSync(join(earlier, 'world.json'), 'utf8')).toBe('{"from":"earlier"}\n');
    expect(readFileSync(join(current, 'villagers.json'), 'utf8')).toBe('[{"id":"new"}]\n');
  });

  it('leaves both folders untouched when the current one is not empty and holds no village', () => {
    const root = appData();
    const earlier = join(root, 'Agent Village');
    const current = join(root, 'AgentVerse');
    writeAt(earlier, 'world.json', '{"seed":4}\n');
    writeAt(earlier, 'villagers.json', '[{"id":"pip","workspaceDir":"x"}]\n');
    writeAt(current, 'Local State', 'chromium-bytes\n');
    const logs: string[] = [];
    const result = resolveDataFolder({ appDataDir: root, override: undefined, log: (message) => logs.push(message) });
    expect(result).toBe(earlier);
    expect(readFileSync(join(earlier, 'world.json'), 'utf8')).toBe('{"seed":4}\n');
    expect(readFileSync(join(earlier, 'villagers.json'), 'utf8')).toBe('[{"id":"pip","workspaceDir":"x"}]\n');
    expect(readFileSync(join(current, 'Local State'), 'utf8')).toBe('chromium-bytes\n');
    expect(logs).toHaveLength(1);
    expect(logs.join('\n')).not.toContain('chromium-bytes');
    expect(logs.join('\n')).not.toContain('workspaceDir');
  });

  it('moves an unreadable villagers.json byte for byte and does not throw', () => {
    const root = appData();
    const earlier = join(root, 'Agent Village');
    const raw = '{ this is not json, "secret": "do-not-log" }';
    writeAt(earlier, 'villagers.json', raw);
    writeAt(earlier, 'world.json', '{}\n');
    const logs: string[] = [];
    let result = '';
    expect(() => {
      result = resolveDataFolder({ appDataDir: root, override: undefined, log: (message) => logs.push(message) });
    }).not.toThrow();
    expect(result).toBe(join(root, 'AgentVerse'));
    expect(existsSync(earlier)).toBe(false);
    expect(readFileSync(join(result, 'villagers.json'))).toEqual(Buffer.from(raw));
    expect(logs).toHaveLength(1);
    expect(logs.join('\n')).not.toContain('do-not-log');
    expect(logs.join('\n')).not.toContain('not json');
  });

  it('leaves a villagers.json that is not a list of villagers byte for byte', () => {
    const root = appData();
    const earlier = join(root, 'Agent Village');
    const raw = '{"not":"a list"}\n';
    writeAt(earlier, 'villagers.json', raw);
    const logs: string[] = [];
    expect(() => resolveDataFolder({ appDataDir: root, override: undefined, log: (message) => logs.push(message) })).not.toThrow();
    expect(readFileSync(join(root, 'AgentVerse', 'villagers.json'))).toEqual(Buffer.from(raw));
    expect(logs).toHaveLength(1);
    expect(logs.join('\n')).not.toContain('not');
  });

  it('changes nothing when it is run a second time', () => {
    const root = appData();
    const earlier = join(root, 'Agent Village');
    const current = join(root, 'AgentVerse');
    const profile = {
      id: 'pip',
      name: 'Pip',
      workspaceDir: join(earlier, 'villagers', 'pip', 'workspace'),
      note: 'same',
    };
    writeAt(earlier, 'villagers.json', `${JSON.stringify([profile], null, 2)}\n`);
    writeAt(earlier, 'world.json', '{"seed":9}\n');
    const first = resolveDataFolder({ appDataDir: root, override: undefined });
    const snapshot = filesUnder(current);
    const modified = statSync(join(current, 'villagers.json')).mtimeMs;
    const logs: string[] = [];
    const second = resolveDataFolder({ appDataDir: root, override: undefined, log: (message) => logs.push(message) });
    expect(first).toBe(current);
    expect(second).toBe(current);
    expect(existsSync(earlier)).toBe(false);
    expect(filesUnder(current)).toEqual(snapshot);
    expect(statSync(join(current, 'villagers.json')).mtimeMs).toBe(modified);
    expect(logs).toEqual([]);
  });
});
