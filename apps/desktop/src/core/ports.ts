import type { CredentialStatus, VillagerId } from '@agent-village/protocol';

/**
 * The part of credential storage the controller needs. Deliberately has no way to read the key
 * back: only the main process's runtime wiring may do that.
 */
export interface CredentialManager {
  status(): Promise<CredentialStatus>;
  /** Stores the key securely, or refuses (status shows encryptionAvailable false). */
  save(key: string): Promise<CredentialStatus>;
  clear(): Promise<CredentialStatus>;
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
