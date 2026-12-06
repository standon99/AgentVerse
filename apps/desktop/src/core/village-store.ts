import type { JournalEntry, VillagerId, VillagerProfile } from '@agent-village/protocol';

/**
 * Where villagers and their journals live between launches. Kept behind an interface because it
 * moves to a dedicated persistence package (SQLite) in a later milestone.
 */
export interface VillageStore {
  loadProfiles(): Promise<VillagerProfile[]>;
  /** Insert or replace one profile. */
  saveProfile(profile: VillagerProfile): Promise<void>;
  loadJournal(villagerId: VillagerId): Promise<JournalEntry[]>;
  /** Append-only: entries are never rewritten or removed. */
  appendJournal(villagerId: VillagerId, entries: readonly JournalEntry[]): Promise<void>;
}

/** Keeps everything in memory. Used by the simulated bridge and by tests. */
export class InMemoryVillageStore implements VillageStore {
  private readonly profiles = new Map<VillagerId, VillagerProfile>();
  private readonly journals = new Map<VillagerId, JournalEntry[]>();

  async loadProfiles(): Promise<VillagerProfile[]> {
    return [...this.profiles.values()].map((profile) => ({ ...profile }));
  }

  async saveProfile(profile: VillagerProfile): Promise<void> {
    this.profiles.set(profile.id, { ...profile });
  }

  async loadJournal(villagerId: VillagerId): Promise<JournalEntry[]> {
    return [...(this.journals.get(villagerId) ?? [])];
  }

  async appendJournal(villagerId: VillagerId, entries: readonly JournalEntry[]): Promise<void> {
    const journal = this.journals.get(villagerId) ?? [];
    journal.push(...entries);
    this.journals.set(villagerId, journal);
  }
}
