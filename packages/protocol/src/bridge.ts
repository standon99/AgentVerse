import type { AgentEventListener, PermissionDecision, PermissionRequest, PermissionRequestId } from './agent-events.js';
import type { VillagerId, VillagerProfile } from './villager.js';

export interface CredentialStatus {
  readonly hasApiKey: boolean;
  /** False when the operating system offers no secure storage; the key is then refused, not stored in plain text. */
  readonly encryptionAvailable: boolean;
}

export interface JournalEntry {
  readonly id: string;
  /** ISO 8601. */
  readonly at: string;
  readonly role: 'user' | 'assistant' | 'status' | 'system';
  readonly text: string;
}

/**
 * What the villager is doing, as far as the view is concerned.
 * - dormant: saved conversation, no process, costs nothing until woken.
 * - idle: awake and waiting for a prompt.
 * - working: a turn is running.
 * - waiting-approval: a turn is paused on a permission request.
 * - has-result: a turn finished and the user has not looked at the result yet.
 */
export type VillagerActivity = 'dormant' | 'idle' | 'working' | 'waiting-approval' | 'has-result';

export interface VillagerView {
  readonly profile: VillagerProfile;
  readonly activity: VillagerActivity;
  readonly pendingPermission?: PermissionRequest;
  readonly journal: readonly JournalEntry[];
}

export interface AppSnapshot {
  readonly villagers: readonly VillagerView[];
  readonly credentials: CredentialStatus;
}

export type VillagerPatch = Partial<Pick<VillagerProfile, 'name' | 'providerId' | 'model' | 'trust'>>;

/**
 * The view's only door to the rest of the app. In Electron it is implemented over IPC and
 * exposed as `window.village`; in a plain browser a simulated implementation stands in, so
 * the view can be developed and tested without Electron.
 */
export interface VillageBridge {
  getSnapshot(): Promise<AppSnapshot>;
  sendPrompt(villagerId: VillagerId, text: string): Promise<void>;
  resolvePermission(villagerId: VillagerId, requestId: PermissionRequestId, decision: PermissionDecision): Promise<void>;
  interrupt(villagerId: VillagerId): Promise<void>;
  /** Dormant to idle. Spends nothing until the next prompt. */
  wake(villagerId: VillagerId): Promise<void>;
  /** has-result to idle. */
  markResultSeen(villagerId: VillagerId): Promise<void>;
  updateVillager(villagerId: VillagerId, patch: VillagerPatch): Promise<void>;
  /** The key goes straight to secure storage in the main process and is never returned. */
  setApiKey(key: string): Promise<CredentialStatus>;
  clearApiKey(): Promise<CredentialStatus>;
  /** Raw agent events, for streaming text into bubbles. Returns an unsubscribe function. */
  onAgentEvent(listener: AgentEventListener): () => void;
  /** Pushed whenever app state changes. Returns an unsubscribe function. */
  onSnapshot(listener: (snapshot: AppSnapshot) => void): () => void;
}

/** IPC channel names shared by the main process and the preload script. */
export const IPC = {
  getSnapshot: 'village:get-snapshot',
  sendPrompt: 'village:send-prompt',
  resolvePermission: 'village:resolve-permission',
  interrupt: 'village:interrupt',
  wake: 'village:wake',
  markResultSeen: 'village:mark-result-seen',
  updateVillager: 'village:update-villager',
  setApiKey: 'village:set-api-key',
  clearApiKey: 'village:clear-api-key',
  agentEvent: 'village:agent-event',
  snapshot: 'village:snapshot',
} as const;
