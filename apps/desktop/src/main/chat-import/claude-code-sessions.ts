import { stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { MAX_LISTED_SESSIONS, SESSION_ID_PATTERN } from '@agentverse/protocol';
import type { ClaudeCodeSessions, FoundSession, FoundSessions } from '../../core/chat-import/chat-import-service.js';
import { TranscriptReader, type TranscriptContents } from '../../core/chat-import/claude-transcript.js';
import type { ImportedMessage } from '../../core/chat-import/imported-conversation.js';
import { linesOf, type AppFileWriter, type ReadOnlyFiles } from './read-only-files.js';

/** A transcript larger than this is listed, but only its first `LARGE_TRANSCRIPT_LINES` lines are read. */
export const LARGE_TRANSCRIPT_BYTES = 50 * 1024 * 1024;
export const LARGE_TRANSCRIPT_LINES = 200;
/** How many transcripts are read at once while listing. */
const READ_AT_ONCE = 8;

/** Claude Code's config folder: `CLAUDE_CONFIG_DIR` when set, otherwise `~/.claude`. */
export function claudeConfigDir(env: Readonly<Record<string, string | undefined>>, homeDir: string): string {
  const configured = env['CLAUDE_CONFIG_DIR']?.trim();
  return configured ? configured : join(homeDir, '.claude');
}

/** One session transcript that passed the path rules. */
export interface TranscriptFile {
  readonly sessionId: string;
  /** The folder's name under `projects`, as Claude Code encoded the project's path. */
  readonly projectFolder: string;
  /** Resolved, and checked to be `<config>/projects/<folder>/<session id>.jsonl`. */
  readonly path: string;
  readonly size: number;
  readonly modifiedMs: number;
}

/**
 * The only door into Claude Code's config folder. It lists `projects` and the folders in it, and
 * reads files named `<session id>.jsonl` directly inside those folders; nothing else there is
 * ever opened, written or deleted. Every path is resolved (symbolic links followed) and must
 * still be exactly `<config>/projects/<folder>/<file>` inside the resolved config folder, so a
 * link pointing out of it, or between its folders, is refused.
 */
export class ClaudeConfigFolder {
  constructor(
    private readonly files: ReadOnlyFiles,
    readonly configDir: string,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  /** Every session transcript, in no particular order. An absent config or projects folder has none. */
  async transcripts(): Promise<TranscriptFile[]> {
    const root = await this.root();
    if (root === undefined) return [];
    const projects = join(root, 'projects');
    const realProjects = await missingAsUndefined(this.files.realpath(projects));
    if (realProjects === undefined || !this.same(realProjects, projects)) return [];
    const found: TranscriptFile[] = [];
    for (const folder of await this.files.list(projects)) {
      if (!isPlainName(folder.name) || (folder.kind !== 'directory' && folder.kind !== 'symlink')) continue;
      const folderPath = join(projects, folder.name);
      const realFolder = await missingAsUndefined(this.files.realpath(folderPath));
      if (realFolder === undefined || !this.same(realFolder, folderPath)) continue;
      const entries = await this.files.list(folderPath).catch(() => []);
      for (const entry of entries) {
        const sessionId = sessionIdOf(entry.name);
        if (sessionId === undefined || (entry.kind !== 'file' && entry.kind !== 'symlink')) continue;
        const file = await this.check(root, folder.name, entry.name);
        if (file === undefined) continue;
        const facts = await missingAsUndefined(this.files.facts(file));
        if (facts === undefined || !facts.isFile) continue;
        found.push({ sessionId, projectFolder: folder.name, path: file, size: facts.size, modifiedMs: facts.modifiedMs });
      }
    }
    return found;
  }

  /** The transcript's lines, read-only, after checking its path again; at most `maxLines`. */
  async *lines(file: TranscriptFile, maxLines?: number): AsyncGenerator<string> {
    const path = await this.recheck(file);
    yield* linesOf(this.files.text(path), maxLines);
  }

  /** The transcript's text in pieces, read-only, after checking its path again. */
  async *text(file: TranscriptFile): AsyncGenerator<string> {
    yield* this.files.text(await this.recheck(file));
  }

  private async recheck(file: TranscriptFile): Promise<string> {
    const root = await this.root();
    const path = root === undefined ? undefined : await this.check(root, file.projectFolder, `${file.sessionId}.jsonl`);
    if (path === undefined) throw new Error('The session file is no longer where Claude Code keeps sessions.');
    return path;
  }

  private async root(): Promise<string | undefined> {
    return missingAsUndefined(this.files.realpath(this.configDir));
  }

  /** The resolved path of `<root>/projects/<folder>/<name>`, or undefined unless it resolves to exactly that place. */
  private async check(root: string, folder: string, name: string): Promise<string | undefined> {
    if (!isPlainName(folder) || sessionIdOf(name) === undefined) return undefined;
    const expected = join(root, 'projects', folder, name);
    const real = await missingAsUndefined(this.files.realpath(expected));
    if (real === undefined || !this.same(real, expected)) return undefined;
    const parts = relative(root, real).split(sep);
    if (parts.length !== 3 || parts.some((part) => part === '..' || part === '')) return undefined;
    return real;
  }

  private same(a: string, b: string): boolean {
    const caseless = this.platform === 'win32' || this.platform === 'darwin';
    return caseless ? a.toLowerCase() === b.toLowerCase() : a === b;
  }
}

export interface ClaudeCodeSessionSourceDeps {
  readonly folder: ClaudeConfigFolder;
  /** Whether a path is a folder that exists. Only ever asked about a session's working directory, never about the config folder. */
  readonly isFolder: (path: string) => Promise<boolean>;
  /** Folders a villager may not work in: the Claude Code folder itself and the app's own data. */
  readonly protectedDirs: readonly string[];
  /** The village's own Claude Code config folder, where resumable copies of sessions go. */
  readonly appConfigDir: string;
  readonly writer: AppFileWriter;
}

/**
 * Claude Code's saved sessions, listed newest first and read under the folder's rules. Remembers
 * the latest listing, and reads or copies only sessions from it.
 */
export class ClaudeCodeSessionSource implements ClaudeCodeSessions {
  private listed = new Map<string, TranscriptFile>();
  /** What each transcript held, by path; reused while its size and time are unchanged. */
  private readonly cache = new Map<string, { size: number; modifiedMs: number; contents: TranscriptContents }>();

  constructor(private readonly deps: ClaudeCodeSessionSourceDeps) {}

  async list(): Promise<FoundSessions> {
    let files: TranscriptFile[];
    try {
      files = await this.deps.folder.transcripts();
    } catch (error) {
      return { ok: false, reason: `Could not look through ${this.deps.folder.configDir}: ${errorCode(error)}` };
    }
    files.sort((a, b) => b.modifiedMs - a.modifiedMs || compare(a.sessionId, b.sessionId));
    const newest = files.slice(0, MAX_LISTED_SESSIONS);
    this.listed = new Map(newest.map((file) => [file.sessionId, file]));
    const sessions = await mapAtMost(newest, READ_AT_ONCE, async (file) => {
      const contents = await this.summary(file).catch(() => undefined);
      return contents === undefined ? undefined : this.describe(file, contents);
    });
    return { ok: true, total: files.length, folder: this.deps.folder.configDir, sessions: sessions.filter((session): session is FoundSession => session !== undefined) };
  }

  async read(sessionId: string): Promise<{ ok: true; session: FoundSession; messages: readonly ImportedMessage[] } | { ok: false; reason: string }> {
    const file = this.listed.get(sessionId);
    if (file === undefined) return { ok: false, reason: 'That session is not in the list. Refresh the list and try again.' };
    try {
      const contents = await this.readContents(file, undefined);
      return { ok: true, session: await this.describe(file, contents), messages: contents.messages };
    } catch {
      return { ok: false, reason: 'The session could not be read. It may have been moved or deleted.' };
    }
  }

  async prepareResume(sessionId: string): Promise<void> {
    const file = this.listed.get(sessionId);
    if (file === undefined) throw new Error('That session is not in the list.');
    const target = join(this.deps.appConfigDir, 'projects', file.projectFolder, `${file.sessionId}.jsonl`);
    await this.deps.writer.writeNew(target, this.deps.folder.text(file));
  }

  /** Title, working directory and count, from the cache when the file has not changed. */
  private async summary(file: TranscriptFile): Promise<TranscriptContents> {
    const cached = this.cache.get(file.path);
    if (cached && cached.size === file.size && cached.modifiedMs === file.modifiedMs) return cached.contents;
    const contents = await this.readContents(file, 0);
    this.cache.set(file.path, { size: file.size, modifiedMs: file.modifiedMs, contents });
    return contents;
  }

  /** @param keep how many recent messages to keep; 0 only counts, undefined keeps the import's share. */
  private async readContents(file: TranscriptFile, keep: number | undefined): Promise<TranscriptContents> {
    const reader = new TranscriptReader(new Date(file.modifiedMs).toISOString(), keep);
    const maxLines = file.size > LARGE_TRANSCRIPT_BYTES ? LARGE_TRANSCRIPT_LINES : undefined;
    for await (const line of this.deps.folder.lines(file, maxLines)) reader.add(line);
    return reader.result();
  }

  private async describe(file: TranscriptFile, contents: TranscriptContents): Promise<FoundSession> {
    const cwd = contents.cwd;
    const refusal = await this.folderRefusal(cwd);
    return {
      sessionId: file.sessionId,
      projectName: cwd === undefined ? file.projectFolder : (lastSegment(cwd) ?? cwd),
      projectPath: cwd ?? file.projectFolder,
      title: contents.title,
      lastActiveAt: new Date(file.modifiedMs).toISOString(),
      messageCount: contents.messageCount,
      partial: file.size > LARGE_TRANSCRIPT_BYTES,
      cwd,
      ...(refusal !== undefined ? { ownFolderRefusal: refusal } : {}),
    };
  }

  /** Why a villager cannot work in this folder, or undefined when it can. */
  private async folderRefusal(cwd: string | undefined): Promise<string | undefined> {
    if (cwd === undefined || !isAbsolute(cwd)) return 'The session does not say which folder it worked in, so it cannot continue there.';
    if (this.deps.protectedDirs.some((dir) => isInside(cwd, dir))) return `${cwd} is a folder the village protects, so no villager may work in it.`;
    return (await this.deps.isFolder(cwd).catch(() => false)) ? undefined : `The folder ${cwd} no longer exists, so the session cannot continue there.`;
  }
}

export async function isExistingFolder(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

/** Whether `child` is `parent` or inside it, judged on the paths as written. */
export function isInside(child: string, parent: string): boolean {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith('..') && !isAbsolute(path));
}

function sessionIdOf(name: string): string | undefined {
  if (!name.endsWith('.jsonl')) return undefined;
  const id = name.slice(0, -'.jsonl'.length);
  return SESSION_ID_PATTERN.test(id) ? id : undefined;
}

/** A single folder or file name: no separators, not `.` or `..`. */
function isPlainName(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..' && !/[\\/]/.test(name) && !name.includes('\0');
}

function lastSegment(path: string): string | undefined {
  return path.split(/[\\/]+/).filter((part) => part !== '').at(-1);
}

async function missingAsUndefined<T>(promise: Promise<T>): Promise<T | undefined> {
  try {
    return await promise;
  } catch {
    return undefined;
  }
}

/** Runs `work` over the items with at most `limit` running at once; results keep the items' order. */
async function mapAtMost<T, R>(items: readonly T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function errorCode(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === 'string' ? code : 'it could not be read';
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
