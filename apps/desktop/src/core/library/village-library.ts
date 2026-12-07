import {
  MAX_LIBRARY_FACTS,
  type AgentLibraryAccess,
  type LibraryAddResult,
  type LibraryCommand,
  type LibraryCommandReply,
  type LibraryUpdate,
  type LibraryView,
  type VillagerId,
  type VillagerProfile,
} from '@agentverse/protocol';
import { libraryBlock } from './library-context.js';
import { OWNER, type LibraryService } from './library-service.js';

/** The feature kind of the library building. */
export const LIBRARY_KIND = 'library';

/** The villagers, as far as the library needs them: who they are and whether their switch is on. */
export interface LibraryVillagers {
  profile(villagerId: VillagerId): VillagerProfile | undefined;
  profiles(): readonly VillagerProfile[];
}

/** Whether a profile reads and writes the library while one stands. Absent (older saves) is off. */
export function sharesLibrary(profile: Pick<VillagerProfile, 'sharesLibrary'> | undefined): boolean {
  return profile?.sharesLibrary === true;
}

/**
 * The library seen from the rest of the core: the panel's view and commands, the block a villager
 * reads before a turn, and the agents' door (`access`). Facts are read and written only for
 * villagers whose switch is on, and only while a library building stands.
 */
export class VillageLibrary {
  /** What the agent runtime is given: everything checked again here, whatever the provider. */
  readonly access: AgentLibraryAccess;
  private villagers: LibraryVillagers | undefined;
  private readonly listeners = new Set<(update: LibraryUpdate) => void>();
  private lastSharers = '[]';

  constructor(readonly service: LibraryService) {
    this.access = {
      enabledFor: (villagerId) => this.enabledFor(villagerId),
      facts: () => (this.service.isOpen ? this.service.list() : []),
      add: (villagerId, text) => this.addFor(villagerId, text),
      search: (query) => (this.service.isOpen ? this.service.search(query) : []),
    };
    service.onChange((change) => {
      const author = change.added?.authorId;
      const addedBy = author !== undefined && author !== OWNER.id ? change.added?.authorName : undefined;
      this.emit({ view: this.view(), ...(addedBy !== undefined ? { addedBy } : {}) });
    });
  }

  /** Gives the library its villagers once they are loaded. */
  attach(villagers: LibraryVillagers): void {
    this.villagers = villagers;
  }

  /** Whether a library building stands, from the world's features. */
  setStanding(standing: boolean): void {
    this.service.setOpen(standing);
  }

  enabledFor(villagerId: VillagerId): boolean {
    return this.service.isOpen && sharesLibrary(this.villagers?.profile(villagerId));
  }

  /** The block for a villager's next turn, or undefined when it does not share the library or none stands. */
  contextFor(profile: VillagerProfile): string | undefined {
    if (!this.service.isOpen || !sharesLibrary(profile)) return undefined;
    return libraryBlock(this.service.list());
  }

  view(): LibraryView {
    const sharers = (this.villagers?.profiles() ?? []).filter(sharesLibrary).map(({ id, name }) => ({ id, name }));
    return { open: this.service.isOpen, facts: this.service.list(), capacity: MAX_LIBRARY_FACTS, sharers };
  }

  command(command: LibraryCommand): LibraryCommandReply {
    switch (command.type) {
      case 'add': {
        const result = this.service.add(command.text, OWNER);
        return { view: this.view(), ...refusalOf(result) };
      }
      case 'remove':
        this.service.remove(command.id);
        return { view: this.view() };
      case 'clear':
        this.service.clear();
        return { view: this.view() };
    }
  }

  onUpdate(listener: (update: LibraryUpdate) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Called when the villagers change; tells the panel when the list of who shares the library did. */
  villagersChanged(): void {
    const key = this.sharersKey();
    if (key === this.lastSharers) return;
    this.lastSharers = key;
    this.emit({ view: this.view() });
  }

  private sharersKey(): string {
    return JSON.stringify((this.villagers?.profiles() ?? []).filter(sharesLibrary).map(({ id, name }) => [id, name]));
  }

  private addFor(villagerId: VillagerId, text: string): LibraryAddResult {
    const profile = this.villagers?.profile(villagerId);
    if (!profile || !this.enabledFor(villagerId)) {
      return { status: 'refused', reason: 'This villager does not share library facts, or there is no library.' };
    }
    return this.service.add(text, { id: profile.id, name: profile.name });
  }

  private emit(update: LibraryUpdate): void {
    for (const listener of [...this.listeners]) listener(update);
  }
}

function refusalOf(result: LibraryAddResult): { refusal?: string } {
  if (result.status === 'refused') return { refusal: result.reason };
  if (result.status === 'duplicate') return { refusal: 'That fact is already in the library.' };
  return {};
}

/** Whether any of these features is a library building. */
export function hasLibrary(features: readonly { readonly kind: string }[]): boolean {
  return features.some((feature) => feature.kind === LIBRARY_KIND);
}
