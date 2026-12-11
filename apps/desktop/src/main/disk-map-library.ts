import { mkdir, readdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { readMapData } from '@agentverse/sim';
import type { MapLibraryStore, SavedMap } from '../core/world/map-library.js';
import { writeJsonAtomically } from './world-document-store.js';

const filePattern = /^[a-f0-9-]{36}\.json$/;

/** Stores maps under opaque, portable filenames, keeping the owner's name inside each file. */
export class DiskMapLibrary implements MapLibraryStore {
  constructor(private readonly directory: string, private readonly reportError: (message: string, error: unknown) => void) {}

  async list(): Promise<readonly SavedMap[]> {
    await mkdir(this.directory, { recursive: true });
    const names = (await readdir(this.directory)).filter((name) => filePattern.test(name)).sort().reverse();
    const entries = await Promise.all(names.map(async (name): Promise<SavedMap | undefined> => {
      try {
        const entry = JSON.parse(await readFile(join(this.directory, name), 'utf8')) as SavedMap;
        if (entry.id + '.json' !== name || typeof entry.name !== 'string' || !Number.isFinite(entry.savedAt)) {
          throw new Error('The saved map details are damaged.');
        }
        return { ...entry, map: readMapData(entry.map) };
      } catch (error) {
        this.reportError(`Could not read saved map ${name}`, error);
        return undefined;
      }
    }));
    return entries.filter((entry) => entry !== undefined);
  }

  async write(entry: SavedMap): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    await writeJsonAtomically(this.path(entry.id), entry);
  }

  async delete(id: string): Promise<void> {
    await unlink(this.path(id));
  }

  private path(id: string): string {
    const filename = id + '.json';
    if (!filePattern.test(filename)) throw new Error('That map has an invalid file name.');
    return join(this.directory, filename);
  }
}
