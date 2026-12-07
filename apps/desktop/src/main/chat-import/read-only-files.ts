import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, realpath, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';

/** A folder entry, by what kind of thing it is without following it. */
export interface FolderEntry {
  readonly name: string;
  readonly kind: 'file' | 'directory' | 'symlink' | 'other';
}

export interface FileFacts {
  readonly size: number;
  readonly modifiedMs: number;
  readonly isFile: boolean;
}

/**
 * Everything the import may do in the Claude Code folder, and nothing more: resolve a path, list
 * a folder, look at a file's size and time, and read a file's text. There is no write, delete or
 * rename. Injected so tests can record every path it is asked about.
 */
export interface ReadOnlyFiles {
  realpath(path: string): Promise<string>;
  list(path: string): Promise<FolderEntry[]>;
  facts(path: string): Promise<FileFacts>;
  /** The file's text in pieces, opened read-only. Stop iterating to close it early. */
  text(path: string): AsyncIterable<string>;
}

export const nodeReadOnlyFiles: ReadOnlyFiles = {
  realpath: (path) => realpath(path),
  async list(path) {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.map((entry) => ({
      name: entry.name,
      kind: entry.isSymbolicLink() ? 'symlink' : entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : 'other',
    }));
  },
  async facts(path) {
    const facts = await stat(path);
    return { size: facts.size, modifiedMs: facts.mtimeMs, isFile: facts.isFile() };
  },
  text(path) {
    return createReadStream(path, { flags: 'r', encoding: 'utf8' }) as AsyncIterable<string>;
  },
};

/** The text split into lines, at most `maxLines` of them; reading stops (and the file closes) once they are read. */
export async function* linesOf(pieces: AsyncIterable<string>, maxLines = Number.POSITIVE_INFINITY): AsyncGenerator<string> {
  let rest = '';
  let count = 0;
  if (maxLines <= 0) return;
  for await (const piece of pieces) {
    rest += piece;
    let at = rest.indexOf('\n');
    while (at !== -1) {
      yield rest.slice(0, at);
      if (++count >= maxLines) return;
      rest = rest.slice(at + 1);
      at = rest.indexOf('\n');
    }
  }
  if (rest.length > 0) yield rest;
}

/** Writes a new file in the app's own folders from text pieces; never replaces one that is there. */
export interface AppFileWriter {
  /** Resolves false when the file already existed and was left alone. */
  writeNew(path: string, pieces: AsyncIterable<string>): Promise<boolean>;
}

export const nodeAppFileWriter: AppFileWriter = {
  async writeNew(path, pieces) {
    await mkdir(dirname(path), { recursive: true });
    try {
      await pipeline(pieces, createWriteStream(path, { flags: 'wx', encoding: 'utf8' }));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
      // A copy cut short would later pass for a whole one.
      await rm(path, { force: true });
      throw error;
    }
  },
};
