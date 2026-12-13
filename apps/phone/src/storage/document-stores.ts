import { SNAPSHOT_VERSION } from '@agentverse/sim';
import type { DocumentStore } from '../../../desktop/src/core/ports.js';
import type { TextFiles } from './text-files.js';

/** How many copies of the world from before an upgrade are kept. */
const BACKUPS_KEPT = 5;

/**
 * One JSON document in one file (the director, the library). A file that does not parse is copied
 * aside and treated as absent, so a damaged save cannot stop the village from starting.
 */
export class FileDocumentStore implements DocumentStore {
  constructor(
    private readonly files: TextFiles,
    private readonly path: string,
    private readonly reportError: (message: string, error: unknown) => void,
  ) {}

  async load(): Promise<unknown> {
    const text = await this.files.read(this.path);
    if (text === undefined) return undefined;
    try {
      return JSON.parse(text) as unknown;
    } catch (error) {
      const aside = `${this.path}.unreadable-${datedName()}`;
      await this.files.copy(this.path, aside);
      await this.files.remove(this.path);
      this.reportError(`${this.path} is not valid JSON; kept it as ${aside}`, error);
      return undefined;
    }
  }

  save(document: unknown): Promise<void> {
    return this.files.write(this.path, JSON.stringify(document));
  }
}

/**
 * The world's save. Like the desktop app's: the save from before an upgrade or a migration is
 * copied before it is first written over, and one that cannot be opened is kept under a dated name.
 */
export class WorldFileStore implements DocumentStore {
  private preserve = false;

  constructor(
    private readonly files: TextFiles,
    private readonly path: string,
    private readonly appVersion: string,
  ) {}

  async load(): Promise<unknown> {
    const text = await this.files.read(this.path);
    if (text === undefined) return undefined;
    const raw = JSON.parse(text) as { appVersion?: unknown; version?: unknown } | null;
    this.preserve = raw?.appVersion !== this.appVersion || raw?.version !== SNAPSHOT_VERSION;
    return raw;
  }

  keepOriginal(): void {
    this.preserve = true;
  }

  async setAside(): Promise<string> {
    const aside = `${this.path}.unreadable-${datedName()}`;
    await this.files.copy(this.path, aside);
    await this.files.remove(this.path);
    this.preserve = false;
    return aside;
  }

  async save(document: unknown): Promise<void> {
    if (this.preserve) await this.backUp();
    await this.files.write(this.path, JSON.stringify({ ...(document as object), appVersion: this.appVersion }));
  }

  private async backUp(): Promise<void> {
    const prefix = `${this.path}.backup-`;
    await this.files.copy(this.path, prefix + datedName());
    this.preserve = false;
    const old = (await this.files.list('')).filter((name) => name.startsWith(prefix)).sort().reverse().slice(BACKUPS_KEPT);
    for (const name of old) await this.files.remove(name);
  }
}

/** Sorts by time, and never repeats within a run. */
function datedName(): string {
  return `${new Date().toISOString().replace(/[:.]/g, '-')}-${globalThis.crypto.randomUUID()}`;
}
