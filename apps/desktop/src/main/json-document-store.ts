import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { DocumentStore } from '../core/ports.js';

/**
 * One JSON document in one file (the world, the director). Writes go to a temporary file that is
 * then renamed over the old one, so a crash mid-write never leaves a truncated document. A file
 * that does not parse is renamed aside (kept for inspection, never deleted) and treated as absent,
 * so a damaged save cannot stop the village from starting.
 */
export class JsonFileDocumentStore implements DocumentStore {
  constructor(
    private readonly filePath: string,
    private readonly reportError: (message: string, error: unknown) => void,
  ) {}

  async load(): Promise<unknown> {
    let text: string;
    try {
      text = await readFile(this.filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return undefined;
      }
      throw error;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch (error) {
      const aside = `${this.filePath}.unreadable-${Date.now()}`;
      this.reportError(`${this.filePath} is not valid JSON; moved it to ${aside}`, error);
      await rename(this.filePath, aside);
      return undefined;
    }
  }

  async save(document: unknown): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const temporary = `${this.filePath}.tmp`;
    await writeFile(temporary, JSON.stringify(document), 'utf8');
    await rename(temporary, this.filePath);
  }
}
