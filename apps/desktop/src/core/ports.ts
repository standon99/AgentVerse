import type { CredentialStatus, KeyProvider, VillagerId } from '@agentverse/protocol';

/**
 * The part of credential storage the controller needs. Deliberately has no way to read the key
 * back: only the main process's runtime wiring may do that.
 */
export interface CredentialManager {
  status(): Promise<CredentialStatus>;
  /** Stores the key securely, or refuses (status shows encryptionAvailable false). */
  save(provider: KeyProvider, key: string): Promise<CredentialStatus>;
  clear(provider: KeyProvider): Promise<CredentialStatus>;
}

/** Creates a villager's working folder. On disk in Electron; a pretend path in the browser. */
export interface WorkspaceProvisioner {
  provision(villagerId: VillagerId): Promise<string>;
}

export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** Produces unique ids for villagers and journal entries. */
export type IdGenerator = () => string;

/** Runs a callback later; returns a function that cancels it. Injected so tests control time. */
export interface Scheduler {
  schedule(delayMs: number, callback: () => void): () => void;
}

export const timerScheduler: Scheduler = {
  schedule(delayMs, callback) {
    const handle = setTimeout(callback, Math.max(0, delayMs));
    return () => clearTimeout(handle);
  },
};

/**
 * Keeps one JSON document between launches (the world, the director). Load returns undefined
 * when nothing was saved; a document that cannot be read is reported and set aside by the
 * implementation, so a damaged file never stops the village from starting.
 */
export interface DocumentStore {
  load(): Promise<unknown>;
  save(document: unknown): Promise<void>;
  /** Preserves a save that could not be opened and returns where it was kept. */
  setAside?(): Promise<string>;
  /** Keeps the original file before saving a migrated world. */
  keepOriginal?(): void;
}

export class InMemoryDocumentStore implements DocumentStore {
  private document: unknown;

  constructor(initial?: unknown) {
    this.document = initial;
  }

  async load(): Promise<unknown> {
    // A deep copy, as a file round trip would give, so callers never share objects with the store.
    return this.document === undefined ? undefined : JSON.parse(JSON.stringify(this.document));
  }

  async save(document: unknown): Promise<void> {
    this.document = JSON.parse(JSON.stringify(document));
  }

  get saved(): unknown {
    return this.document;
  }
}
