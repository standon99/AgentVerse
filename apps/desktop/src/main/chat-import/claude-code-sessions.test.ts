import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_LISTED_SESSIONS } from '@agentverse/protocol';
import { ClaudeCodeSessionSource, ClaudeConfigFolder, claudeConfigDir, LARGE_TRANSCRIPT_BYTES, LARGE_TRANSCRIPT_LINES } from './claude-code-sessions.js';
import { nodeReadOnlyFiles, type AppFileWriter, type FileFacts, type FolderEntry, type ReadOnlyFiles } from './read-only-files.js';

const CONFIG = resolve('/fake-home/.claude');
const APP_CONFIG = resolve('/fake-app/agents/claude-config');
const PROJECT = resolve('/fake-home/code/garden');

/** Made-up session ids. */
const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A transcript in Claude Code's shape: a prompt and a reply per exchange. */
function transcript(options: { cwd?: string; prompts?: readonly string[]; summary?: string } = {}): string {
  const lines: string[] = [];
  if (options.summary !== undefined) lines.push(JSON.stringify({ type: 'summary', summary: options.summary, leafUuid: 'l' }));
  (options.prompts ?? ['Water the beans']).forEach((prompt, i) => {
    const at = new Date(Date.UTC(2026, 4, 1, 10, i)).toISOString();
    lines.push(JSON.stringify({ type: 'user', cwd: options.cwd ?? PROJECT, sessionId: 's', message: { role: 'user', content: prompt }, timestamp: at }));
    lines.push(JSON.stringify({ type: 'assistant', message: { id: `m${i}`, role: 'assistant', content: [{ type: 'text', text: `Reply ${i}` }] }, timestamp: at }));
  });
  return `${lines.join('\n')}\n`;
}

/**
 * An in-memory file system that records every path it is asked about. Links are resolved by
 * `realpath`, as the real one does; a file can claim a size larger than its text.
 */
class RecordingFiles implements ReadOnlyFiles {
  readonly calls: { method: string; path: string }[] = [];
  readonly dirs = new Set<string>();
  readonly files = new Map<string, { text: string; size?: number; modifiedMs: number }>();
  readonly links = new Map<string, string>();
  /** How many pieces of each file were handed out. */
  readonly piecesRead = new Map<string, number>();

  dir(path: string): this {
    for (let at = path; !this.dirs.has(at) && dirname(at) !== at; at = dirname(at)) this.dirs.add(at);
    return this;
  }

  file(path: string, text: string, modifiedMs = 0, size?: number): this {
    this.dir(dirname(path));
    this.files.set(path, { text, modifiedMs, ...(size !== undefined ? { size } : {}) });
    return this;
  }

  link(path: string, target: string): this {
    this.dir(dirname(path));
    this.links.set(path, target);
    return this;
  }

  async realpath(path: string): Promise<string> {
    this.calls.push({ method: 'realpath', path });
    return this.resolve(path);
  }

  async list(path: string): Promise<FolderEntry[]> {
    this.calls.push({ method: 'list', path });
    const real = this.resolve(path);
    const children = (paths: Iterable<string>, kind: FolderEntry['kind']): FolderEntry[] => [...paths].filter((p) => dirname(p) === real && p !== real).map((p) => ({ name: p.slice(real.length + 1), kind }));
    return [...children(this.dirs, 'directory'), ...children(this.files.keys(), 'file'), ...children(this.links.keys(), 'symlink')];
  }

  async facts(path: string): Promise<FileFacts> {
    this.calls.push({ method: 'facts', path });
    const real = this.resolve(path);
    const file = this.files.get(real);
    if (file) return { size: file.size ?? file.text.length, modifiedMs: file.modifiedMs, isFile: true };
    return { size: 0, modifiedMs: 0, isFile: false };
  }

  async *text(path: string): AsyncIterable<string> {
    this.calls.push({ method: 'text', path });
    const file = this.files.get(this.resolve(path));
    if (!file) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    // One line per piece, so a test can see where reading stopped.
    for (const piece of file.text.split(/(?<=\n)/)) {
      this.piecesRead.set(path, (this.piecesRead.get(path) ?? 0) + 1);
      yield piece;
    }
  }

  private resolve(path: string): string {
    const parts = path.split(sep);
    let current = parts[0] ?? '';
    for (const part of parts.slice(1)) {
      current = current.endsWith(sep) ? `${current}${part}` : `${current}${sep}${part}`;
      const target = this.links.get(current);
      if (target !== undefined) current = target;
    }
    if (!this.dirs.has(current) && !this.files.has(current)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    return current;
  }
}

class RecordingWriter implements AppFileWriter {
  readonly written = new Map<string, string>();
  async writeNew(path: string, pieces: AsyncIterable<string>): Promise<boolean> {
    let text = '';
    for await (const piece of pieces) text += piece;
    this.written.set(path, text);
    return true;
  }
}

function source(files: ReadOnlyFiles, options: { existing?: readonly string[]; protectedDirs?: readonly string[] } = {}) {
  const writer = new RecordingWriter();
  const asked: string[] = [];
  const existing = new Set(options.existing ?? [PROJECT]);
  const sessions = new ClaudeCodeSessionSource({
    folder: new ClaudeConfigFolder(files, CONFIG),
    isFolder: async (path) => {
      asked.push(path);
      return existing.has(path);
    },
    protectedDirs: options.protectedDirs ?? [CONFIG, resolve('/fake-app')],
    appConfigDir: APP_CONFIG,
    writer,
  });
  return { sessions, writer, asked };
}

/** Whether a path is one the import may touch: the config folder, `projects`, a project folder, or a session transcript in one. */
function allowed(path: string): boolean {
  const parts = relative(CONFIG, path).split(sep);
  if (path === CONFIG) return true;
  if (parts[0] !== 'projects' || parts.length > 3) return false;
  return parts.length < 3 || /^[0-9a-f-]{36}\.jsonl$/.test(parts[2] ?? '');
}

describe('the Claude Code config folder', () => {
  it('is CLAUDE_CONFIG_DIR when set, otherwise .claude in the home folder', () => {
    expect(claudeConfigDir({ CLAUDE_CONFIG_DIR: '/custom/claude' }, '/home/you')).toBe('/custom/claude');
    expect(claudeConfigDir({ CLAUDE_CONFIG_DIR: '  ' }, '/home/you')).toBe(join('/home/you', '.claude'));
    expect(claudeConfigDir({}, '/home/you')).toBe(join('/home/you', '.claude'));
  });
});

describe('the path rules', () => {
  it('reads only projects/*/<session id>.jsonl and never opens credentials, settings or any other file', async () => {
    const files = new RecordingFiles()
      .file(join(CONFIG, '.credentials.json'), '{"secret": true}')
      .file(join(CONFIG, 'settings.json'), '{}')
      .file(join(CONFIG, 'history.jsonl'), transcript())
      .file(join(CONFIG, 'projects', 'stray.jsonl'), transcript())
      .file(join(CONFIG, 'projects', '-code-garden', id(1)), transcript())
      .file(join(CONFIG, 'projects', '-code-garden', `${id(2)}.jsonl`), transcript(), 2000)
      .file(join(CONFIG, 'projects', '-code-garden', 'notes.txt'), 'x')
      .file(join(CONFIG, 'projects', '-code-garden', 'agent-1234.jsonl'), transcript())
      .file(join(CONFIG, 'projects', '-code-garden', id(3), `${id(4)}.jsonl`), transcript())
      .file(join(CONFIG, 'todos', `${id(5)}.jsonl`), transcript());
    const { sessions } = source(files);
    const listing = await sessions.list();
    expect(listing.ok && listing.sessions.map((s) => s.sessionId)).toEqual([id(2)]);
    await sessions.read(id(2));
    await sessions.prepareResume(id(2));
    const outside = files.calls.filter((call) => !allowed(call.path));
    expect(outside, `paths outside the rules: ${JSON.stringify(outside)}`).toEqual([]);
    const opened = files.calls.filter((call) => call.method === 'text').map((call) => call.path);
    expect(new Set(opened)).toEqual(new Set([join(CONFIG, 'projects', '-code-garden', `${id(2)}.jsonl`)]));
  });

  it('refuses a transcript or project folder linked to somewhere outside the config folder', async () => {
    const elsewhere = resolve('/fake-home/elsewhere');
    const files = new RecordingFiles()
      .file(join(elsewhere, `${id(7)}.jsonl`), transcript({ prompts: ['Outside file'] }))
      .file(join(elsewhere, 'folder', `${id(8)}.jsonl`), transcript({ prompts: ['Outside folder'] }))
      .file(join(CONFIG, '.credentials.json'), '{}')
      .link(join(CONFIG, 'projects', '-code-garden', `${id(7)}.jsonl`), join(elsewhere, `${id(7)}.jsonl`))
      .link(join(CONFIG, 'projects', '-linked'), join(elsewhere, 'folder'))
      .link(join(CONFIG, 'projects', '-code-garden', `${id(9)}.jsonl`), join(CONFIG, '.credentials.json'))
      .file(join(CONFIG, 'projects', '-code-garden', `${id(1)}.jsonl`), transcript());
    const { sessions } = source(files);
    const listing = await sessions.list();
    expect(listing.ok && listing.sessions.map((s) => s.sessionId)).toEqual([id(1)]);
    expect(await sessions.read(id(7))).toMatchObject({ ok: false });
    const opened = files.calls.filter((call) => call.method === 'text').map((call) => call.path);
    expect(opened.every((path) => path === join(CONFIG, 'projects', '-code-garden', `${id(1)}.jsonl`)), `opened: ${opened.join(', ')}`).toBe(true);
  });

  it('reads nothing at all when the config folder or its projects folder is missing', async () => {
    const files = new RecordingFiles().dir(resolve('/fake-home'));
    expect(await source(files).sessions.list()).toEqual({ ok: true, sessions: [], total: 0, folder: CONFIG });
    expect(files.calls.filter((call) => call.method !== 'realpath')).toEqual([]);
  });

  it('reads a session again only when the latest listing had it', async () => {
    const files = new RecordingFiles().file(join(CONFIG, 'projects', '-code-garden', `${id(1)}.jsonl`), transcript());
    const { sessions } = source(files);
    expect(await sessions.read(id(1))).toMatchObject({ ok: false, reason: expect.stringContaining('not in the list') });
    await expect(sessions.prepareResume(id(1))).rejects.toThrow();
    expect(files.calls.filter((call) => call.method === 'text')).toEqual([]);
  });

  it('copies a session to continue into the village’s own Claude Code folder, and writes nothing in the user’s', async () => {
    const text = transcript();
    const files = new RecordingFiles().file(join(CONFIG, 'projects', '-code-garden', `${id(1)}.jsonl`), text);
    const { sessions, writer } = source(files);
    await sessions.list();
    await sessions.prepareResume(id(1));
    expect([...writer.written.keys()]).toEqual([join(APP_CONFIG, 'projects', '-code-garden', `${id(1)}.jsonl`)]);
    expect(writer.written.get(join(APP_CONFIG, 'projects', '-code-garden', `${id(1)}.jsonl`))).toBe(text);
  });
});

describe('the path rules on the real file system', () => {
  let root: string | undefined;
  afterEach(async () => {
    if (root) await rm(root, { recursive: true, force: true });
    root = undefined;
  });

  it('refuses links out of the config folder where the platform allows making them, and never opens other files', async (context) => {
    // Resolved, as the folder resolves its own root, so paths compare even where the temp folder has a short name.
    root = await realpath(await mkdtemp(join(tmpdir(), 'village-import-')));
    const config = join(root, '.claude');
    const project = join(config, 'projects', '-work-garden');
    const outside = join(root, 'outside');
    await mkdir(project, { recursive: true });
    await mkdir(join(outside, 'folder'), { recursive: true });
    await writeFile(join(config, '.credentials.json'), '{"claudeAiOauth": "made up"}');
    await writeFile(join(project, `${id(1)}.jsonl`), transcript({ cwd: root }));
    await writeFile(join(outside, `${id(2)}.jsonl`), transcript({ prompts: ['Outside'] }));
    await writeFile(join(outside, 'folder', `${id(3)}.jsonl`), transcript({ prompts: ['Outside folder'] }));
    let linked = 0;
    // A junction needs no special rights on Windows; a file link may, so each is tried on its own.
    await symlink(join(outside, 'folder'), join(config, 'projects', '-linked'), 'junction').then(() => linked++, () => undefined);
    await symlink(join(outside, `${id(2)}.jsonl`), join(project, `${id(2)}.jsonl`), 'file').then(() => linked++, () => undefined);
    await symlink(join(config, '.credentials.json'), join(project, `${id(4)}.jsonl`), 'file').then(() => linked++, () => undefined);
    if (linked === 0) context.skip();

    const calls: string[] = [];
    const spied: ReadOnlyFiles = {
      realpath: (path) => (calls.push(path), nodeReadOnlyFiles.realpath(path)),
      list: (path) => (calls.push(path), nodeReadOnlyFiles.list(path)),
      facts: (path) => (calls.push(path), nodeReadOnlyFiles.facts(path)),
      text: (path) => (calls.push(`open:${path}`), nodeReadOnlyFiles.text(path)),
    };
    const sessions = new ClaudeCodeSessionSource({
      folder: new ClaudeConfigFolder(spied, config),
      isFolder: async () => true,
      protectedDirs: [config],
      appConfigDir: join(root, 'app'),
      writer: { writeNew: async () => true },
    });
    const listing = await sessions.list();
    expect(listing.ok && listing.sessions.map((s) => s.sessionId)).toEqual([id(1)]);
    const opened = calls.filter((call) => call.startsWith('open:')).map((call) => call.slice('open:'.length));
    expect(opened.map((path) => relative(root!, path))).toEqual([join('.claude', 'projects', '-work-garden', `${id(1)}.jsonl`)]);
    expect(calls.some((call) => call.includes('.credentials.json') || call.includes('outside'))).toBe(false);
  });
});

describe('listing sessions', () => {
  it('lists newest first with the project, title, time and message count', async () => {
    const files = new RecordingFiles()
      .file(join(CONFIG, 'projects', '-code-garden', `${id(1)}.jsonl`), transcript({ prompts: ['Older one'] }), Date.UTC(2026, 4, 1))
      .file(join(CONFIG, 'projects', '-code-garden', `${id(2)}.jsonl`), transcript({ summary: 'Bean watering', prompts: ['a', 'b', 'c'] }), Date.UTC(2026, 4, 3))
      .file(join(CONFIG, 'projects', '-code-shed', `${id(3)}.jsonl`), `${transcript({ cwd: resolve('/fake-home/code/shed') })}not json\n{"type":"mystery"}\n`, Date.UTC(2026, 4, 2));
    const listing = await source(files).sessions.list();
    if (!listing.ok) throw new Error(listing.reason);
    expect(listing.sessions.map((s) => [s.sessionId, s.projectName, s.title, s.messageCount, s.lastActiveAt])).toEqual([
      [id(2), 'garden', 'Bean watering', 6, '2026-05-03T00:00:00.000Z'],
      [id(3), 'shed', 'Water the beans', 2, '2026-05-02T00:00:00.000Z'],
      [id(1), 'garden', 'Older one', 2, '2026-05-01T00:00:00.000Z'],
    ]);
    expect(listing.sessions[0]).toMatchObject({ projectPath: PROJECT, partial: false });
  });

  it('lists at most 200 sessions, the newest, and reads no file beyond them', async () => {
    const files = new RecordingFiles();
    for (let n = 1; n <= 205; n++) files.file(join(CONFIG, 'projects', '-code-garden', `${id(n)}.jsonl`), transcript(), n * 1000);
    const listing = await source(files).sessions.list();
    if (!listing.ok) throw new Error(listing.reason);
    expect(listing.sessions).toHaveLength(MAX_LISTED_SESSIONS);
    expect(listing.total).toBe(205);
    expect(listing.sessions[0]?.sessionId).toBe(id(205));
    expect(listing.sessions.at(-1)?.sessionId).toBe(id(6));
    const opened = new Set(files.calls.filter((call) => call.method === 'text').map((call) => call.path));
    expect(opened.size).toBe(200);
    expect(opened.has(join(CONFIG, 'projects', '-code-garden', `${id(5)}.jsonl`))).toBe(false);
  });

  it('lists a transcript over 50 MB but reads only its first 200 lines', async () => {
    const prompts = Array.from({ length: 200 }, (_, i) => `Prompt ${i}`);
    const path = join(CONFIG, 'projects', '-code-garden', `${id(1)}.jsonl`);
    const files = new RecordingFiles().file(path, transcript({ prompts }), 0, LARGE_TRANSCRIPT_BYTES + 1);
    const { sessions } = source(files);
    const listing = await sessions.list();
    expect(listing.ok && listing.sessions[0]).toMatchObject({ messageCount: LARGE_TRANSCRIPT_LINES, partial: true });
    expect(files.piecesRead.get(path)).toBe(LARGE_TRANSCRIPT_LINES);
    const read = await sessions.read(id(1));
    expect(read.ok && read.messages).toHaveLength(LARGE_TRANSCRIPT_LINES);
  });

  it('reads a transcript once and reuses what it found while the file is unchanged', async () => {
    const path = join(CONFIG, 'projects', '-code-garden', `${id(1)}.jsonl`);
    const files = new RecordingFiles().file(path, transcript(), 1);
    const { sessions } = source(files);
    await sessions.list();
    await sessions.list();
    expect(files.calls.filter((call) => call.method === 'text')).toHaveLength(1);
    files.file(path, transcript({ prompts: ['x', 'y'] }), 2);
    const listing = await sessions.list();
    expect(listing.ok && listing.sessions[0]?.messageCount).toBe(4);
  });

  it('says why the session’s own folder cannot be used: missing, protected, or not named', async () => {
    const files = new RecordingFiles()
      .file(join(CONFIG, 'projects', '-gone', `${id(1)}.jsonl`), transcript({ cwd: resolve('/fake-home/code/gone') }), 3)
      .file(join(CONFIG, 'projects', '-claude', `${id(2)}.jsonl`), transcript({ cwd: join(CONFIG, 'projects') }), 2)
      .file(join(CONFIG, 'projects', '-none', `${id(3)}.jsonl`), JSON.stringify({ type: 'user', message: { role: 'user', content: 'No cwd' } }), 1)
      .file(join(CONFIG, 'projects', '-code-garden', `${id(4)}.jsonl`), transcript(), 0);
    const { sessions, asked } = source(files);
    const listing = await sessions.list();
    if (!listing.ok) throw new Error(listing.reason);
    const [gone, inside, none, fine] = listing.sessions;
    expect(gone?.ownFolderRefusal).toContain('no longer exists');
    expect(inside?.ownFolderRefusal).toContain('protects');
    expect(none?.ownFolderRefusal).toContain('does not say which folder');
    expect(none?.projectName).toBe('-none');
    expect(fine?.ownFolderRefusal).toBeUndefined();
    // The protected folder is refused before anything is asked about it.
    expect(asked).not.toContain(join(CONFIG, 'projects'));
  });
});
