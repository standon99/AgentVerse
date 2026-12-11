import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { DocumentStore } from '../core/ports.js';
import { SNAPSHOT_VERSION } from '@agentverse/sim';

function datedName(): string {
  return new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID();
}

/** Writes beside the destination, then replaces it in one filesystem operation. */
export async function writeJsonAtomically(file: string, document: unknown): Promise<void> {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(document), { encoding: 'utf8', flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

/** Protects the live save before a recovery or the first write after an upgrade. */
export class WorldDocumentStore implements DocumentStore {
  private preserve = false;

  constructor(private readonly file: string, private readonly appVersion: string) {}

  async load(): Promise<unknown> {
    try {
      const raw: unknown = JSON.parse(await readFile(this.file, 'utf8'));
      const saved = raw as { appVersion?: unknown; version?: unknown };
      this.preserve = saved?.appVersion !== this.appVersion || saved?.version !== SNAPSHOT_VERSION;
      return raw;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
  }

  /** Marks an in-memory migration even when the snapshot format version stayed the same. */
  keepOriginal(): void {
    this.preserve = true;
  }

  /** Gives a failed save a unique dated name before releasing its original filename. */
  async setAside(): Promise<string> {
    const aside = `${this.file}.unreadable-${datedName()}`;
    await copyFile(this.file, aside, constants.COPYFILE_EXCL);
    await unlink(this.file);
    this.preserve = false;
    return aside;
  }

  async save(document: unknown): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true });
    if (this.preserve) {
      const prefix = `${basename(this.file)}.backup-`;
      await copyFile(this.file, join(dirname(this.file), prefix + datedName()), constants.COPYFILE_EXCL);
      this.preserve = false;
      const datedBackup = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-f0-9-]{36}$/;
      const old = (await readdir(dirname(this.file), { withFileTypes: true }))
        .filter((entry) => entry.isFile() && entry.name.startsWith(prefix) && datedBackup.test(entry.name.slice(prefix.length)))
        .map((entry) => entry.name).sort().reverse().slice(5);
      for (const name of old) await unlink(join(dirname(this.file), name));
    }
    await writeJsonAtomically(this.file, { ...(document as object), appVersion: this.appVersion });
  }
}
