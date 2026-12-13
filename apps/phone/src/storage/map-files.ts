import { readMapData } from '@agentverse/sim';
import type { MapLibraryStore, SavedMap } from '../../../desktop/src/core/world/map-library.js';
import type { TextFiles } from './text-files.js';

const FOLDER = 'maps';
const FILE_NAME = /^[a-f0-9-]{36}\.json$/;

/** The saved maps, one file each, with the owner's name for the map inside the file. */
export class FileMapLibrary implements MapLibraryStore {
  constructor(
    private readonly files: TextFiles,
    private readonly reportError: (message: string, error: unknown) => void,
  ) {}

  async list(): Promise<readonly SavedMap[]> {
    const names = (await this.files.list(FOLDER)).filter((name) => FILE_NAME.test(name)).sort().reverse();
    const entries = await Promise.all(names.map((name) => this.readEntry(name)));
    return entries.filter((entry) => entry !== undefined);
  }

  write(entry: SavedMap): Promise<void> {
    return this.files.write(path(entry.id), JSON.stringify(entry));
  }

  delete(id: string): Promise<void> {
    return this.files.remove(path(id));
  }

  private async readEntry(name: string): Promise<SavedMap | undefined> {
    try {
      const entry = JSON.parse((await this.files.read(`${FOLDER}/${name}`)) ?? '') as SavedMap;
      if (`${entry.id}.json` !== name || typeof entry.name !== 'string' || !Number.isFinite(entry.savedAt)) {
        throw new Error('The saved map details are damaged.');
      }
      return { ...entry, map: readMapData(entry.map) };
    } catch (error) {
      this.reportError(`Could not read saved map ${name}`, error);
      return undefined;
    }
  }
}

function path(id: string): string {
  const name = `${id}.json`;
  if (!FILE_NAME.test(name)) throw new Error('That map has an invalid file name.');
  return `${FOLDER}/${name}`;
}
