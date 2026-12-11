import type { BaseMapInfo, MapCommand, MapsReply, MapsView, SavedMapInfo } from '@agentverse/protocol';
import { readMapData, type MapData } from '@agentverse/sim';
import type { WorldService } from './world-service.js';

/** One library file, with its list entry and portable map. */
export interface SavedMap extends SavedMapInfo {
  readonly automatic: boolean;
  readonly map: MapData;
}

/** One read-only base map with its list entry. */
export interface BaseMap extends BaseMapInfo {
  readonly map: MapData;
}

/** Storage for individual library entries. */
export interface MapLibraryStore {
  list(): Promise<readonly SavedMap[]>;
  write(entry: SavedMap): Promise<void>;
  delete(id: string): Promise<void>;
}

/** File selection and transfer supplied by the desktop or browser host. */
export interface MapFiles {
  open(): Promise<string | undefined>;
  save(name: string, text: string): Promise<boolean>;
}

/** The library used by the browser preview and tests. */
export class MemoryMapLibrary implements MapLibraryStore {
  private readonly entries = new Map<string, SavedMap>();

  async list(): Promise<readonly SavedMap[]> {
    return [...this.entries.values()];
  }

  async write(entry: SavedMap): Promise<void> {
    this.entries.set(entry.id, entry);
  }

  async delete(id: string): Promise<void> {
    this.entries.delete(id);
  }
}

function baseMapId(id: string): string {
  return 'base:' + id;
}

function nameKey(name: string): string {
  return name.trim().normalize('NFC').toLowerCase();
}

function checkedName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 120 || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new Error('Enter a map name of 1 to 120 characters.');
  }
  return trimmed;
}

/** Serializes map changes and saves a recovery copy before replacing the live map. */
export class MapLibrary {
  private queue: Promise<MapsReply> = Promise.resolve({ ok: false, reason: 'The map library is starting.' });

  constructor(
    private readonly world: WorldService,
    private readonly store: MapLibraryStore,
    private readonly files?: MapFiles,
    private readonly base: readonly BaseMap[] = [],
    private readonly now = Date.now,
    private readonly newId: () => string = () => globalThis.crypto.randomUUID(),
  ) {}

  /** Reads or changes the library, returning a sentence if the request fails. */
  request(command?: MapCommand): Promise<MapsReply> {
    this.queue = this.queue.then(async () => {
      try {
        const summary = command ? await this.apply(command) : undefined;
        return { ok: true, view: await this.view(), ...(summary === undefined ? {} : { summary }) };
      } catch (error) {
        const message = error instanceof Error && !('code' in error) ? error.message : 'The map files could not be accessed.';
        return { ok: false, reason: message };
      }
    });
    return this.queue;
  }

  private async entries(): Promise<SavedMap[]> {
    return [...await this.store.list()].sort((a, b) => b.savedAt - a.savedAt);
  }

  private async view(): Promise<MapsView> {
    const entries = await this.entries();
    const name = entries.find((entry) => entry.id === this.world.currentMapId)?.name
      ?? this.base.find((entry) => baseMapId(entry.id) === this.world.currentMapId)?.name;
    const { width, height } = this.world.world.map;
    return {
      current: { ...(name === undefined ? {} : { name }), width, height, seed: String(this.world.world.seed) },
      base: this.base.map(({ map: _map, ...info }) => info),
      saved: entries.map(({ map: _map, automatic: _automatic, ...info }) => info),
    };
  }

  private entry(name: string, savedAt: number, automatic: boolean, id: string = this.newId()): SavedMap {
    const world = this.world.world;
    const map = world.snapshotMap();
    const buildings = map.features.filter((feature) => world.kinds.features.get(feature.kind)?.tags.includes('building')).length;
    return { id, name, savedAt, automatic, map, width: map.width, height: map.height, seed: String(map.seed), buildings };
  }

  private async backup(action: string): Promise<void> {
    const time = this.now();
    const entry = this.entry(`Before ${action}, ${new Date(time).toLocaleString()}`, time, true);
    await this.store.write(entry);
    const previous = (await this.entries()).filter((saved) => saved.automatic && saved.id !== entry.id);
    for (const old of previous.slice(4)) await this.store.delete(old.id);
  }

  private async apply(command: MapCommand): Promise<string> {
    switch (command.type) {
      case 'save': {
        const name = checkedName(command.name);
        const existing = (await this.entries()).find((entry) => nameKey(entry.name) === nameKey(name));
        if (existing && !command.replace) throw new Error('A saved map already has that name.');
        await this.store.write(this.entry(name, this.now(), false, existing?.id));
        return `Saved “${name}”.`;
      }
      case 'import': {
        const text = await this.files?.open();
        if (text === undefined) return 'Import cancelled.';
        let raw: unknown;
        try {
          raw = JSON.parse(text);
        } catch {
          throw new Error('The map file is damaged.');
        }
        const map = readMapData(raw);
        this.world.world.prepareMap(map);
        await this.backup('importing a map');
        await this.world.replaceMap(this.world.world.prepareMap(map));
        return 'Map imported.';
      }
      case 'generate': {
        const map = this.world.randomMap(command.seed?.trim() || undefined);
        this.world.world.prepareMap(map);
        await this.backup('generating a new environment');
        await this.world.replaceMap(this.world.world.prepareMap(map));
        return 'New environment generated.';
      }
      case 'wipe': {
        this.world.world.prepareWipe();
        await this.backup('wiping buildings and roads');
        await this.world.replaceMap(this.world.world.prepareWipe(), this.world.currentMapId);
        return 'Buildings, sites, placed objects and made ground cleared.';
      }
      default:
        return this.withEntry(command);
    }
  }

  private async load(entry: BaseMap | SavedMap, id: string): Promise<string> {
    this.world.world.prepareMap(entry.map);
    await this.backup(`loading “${entry.name}”`);
    await this.world.replaceMap(this.world.world.prepareMap(entry.map), id);
    return `Loaded “${entry.name}”.`;
  }

  private async withEntry(command: Extract<MapCommand, { id: string }>): Promise<string> {
    if (command.type === 'load-base') {
      const entry = this.base.find(({ id }) => id === command.id);
      if (!entry) throw new Error('That base map is not available.');
      return this.load(entry, baseMapId(entry.id));
    }
    const entries = await this.entries();
    const entry = entries.find(({ id }) => id === command.id);
    if (!entry) throw new Error('That saved map is no longer in the library.');
    switch (command.type) {
      case 'load':
        return this.load(entry, entry.id);
      case 'rename': {
        const name = checkedName(command.name);
        if (entries.some((other) => other.id !== entry.id && nameKey(other.name) === nameKey(name))) {
          throw new Error('A saved map already has that name.');
        }
        await this.store.write({ ...entry, name });
        return `Renamed to “${name}”.`;
      }
      case 'delete':
        await this.store.delete(entry.id);
        return `Deleted “${entry.name}” from the library.`;
      case 'export':
        return await this.files?.save(entry.name, JSON.stringify(entry.map))
          ? `Exported “${entry.name}”.` : 'Export cancelled.';
    }
  }
}
