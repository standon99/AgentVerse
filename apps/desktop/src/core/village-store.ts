import type { JournalEntry, VillagerId, VillagerProfile } from '@agent-village/protocol';

/** A villager who left the village: its last profile, kept with when it left. */
export interface ArchivedVillager {
  readonly profile: VillagerProfile;
  /** ISO 8601. */
  readonly archivedAt: string;
}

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
  /**
   * Moves a villager's profile and journal out of the village into the archive. Nothing is
   * deleted: an archived villager no longer loads, but everything it had can be read back.
   */
  archiveVillager(villagerId: VillagerId, archivedAt: string): Promise<void>;
  /** Everyone who left the village, with when they left. */
  loadArchivedVillagers(): Promise<ArchivedVillager[]>;
}

/** Keeps everything in memory. Used by the simulated bridge and by tests. */
export class InMemoryVillageStore implements VillageStore {
  private readonly profiles = new Map<VillagerId, VillagerProfile>();
  private readonly journals = new Map<VillagerId, JournalEntry[]>();
  private readonly archived: ArchivedVillager[] = [];
  private readonly archivedJournals = new Map<VillagerId, JournalEntry[]>();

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

  async archiveVillager(villagerId: VillagerId, archivedAt: string): Promise<void> {
    const profile = this.profiles.get(villagerId);
    if (profile) {
      this.archived.push({ profile: { ...profile }, archivedAt });
    }
    const journal = this.journals.get(villagerId);
    if (journal) {
      this.archivedJournals.set(villagerId, [...(this.archivedJournals.get(villagerId) ?? []), ...journal]);
    }
    this.profiles.delete(villagerId);
    this.journals.delete(villagerId);
  }

  async loadArchivedVillagers(): Promise<ArchivedVillager[]> {
    return this.archived.map((entry) => ({ profile: { ...entry.profile }, archivedAt: entry.archivedAt }));
  }

  async loadArchivedJournal(villagerId: VillagerId): Promise<JournalEntry[]> {
    return [...(this.archivedJournals.get(villagerId) ?? [])];
  }
}
