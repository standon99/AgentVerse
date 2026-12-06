import type {
  AgentEventListener,
  AppSnapshot,
  CredentialStatus,
  JournalEntry,
  PermissionDecision,
  PermissionRequestId,
  VillageBridge,
  VillagerId,
  VillagerPatch,
  VillagerProfile,
} from '@agent-village/protocol';
import type { CredentialManager } from '../../core/ports.js';
import { systemClock } from '../../core/ports.js';
import { FIRST_VILLAGER, VillageController } from '../../core/village-controller.js';
import { InMemoryVillageStore } from '../../core/village-store.js';
import { longHistory, shortHistory } from './seed-conversations.js';
import { SimulatedAgentRuntime, browserTimer } from './simulated-runtime.js';

/** Notable starting states for the browser preview, chosen with `?scenario=<name>`. */
export const SCENARIOS = [
  'fresh',
  'dormant',
  'dormant-old',
  'working',
  'waiting-approval',
  'has-result',
  'claude-no-key',
  /** Awake, with a conversation long enough to scroll, including a multi-paragraph reply. */
  'long-history',
  /** Asleep, with the same long conversation, for the wake pop-up's recent messages. */
  'dormant-long',
  /** Not a village: a page laying out every UI component and state, for reviewing the look. */
  'ui-gallery',
] as const;
export type Scenario = (typeof SCENARIOS)[number];

export function parseScenario(search: string): Scenario {
  const value = new URLSearchParams(search).get('scenario');
  return (SCENARIOS as readonly string[]).includes(value ?? '') ? (value as Scenario) : 'fresh';
}

/**
 * Pretends to store a key. The browser preview never keeps the text that was typed; it only
 * remembers that something was "saved", so the settings screen can be exercised.
 */
class PretendCredentials implements CredentialManager {
  private stored = false;

  get hasKey(): boolean {
    return this.stored;
  }

  async status(): Promise<CredentialStatus> {
    return { hasApiKey: this.stored, encryptionAvailable: true };
  }

  async save(key: string): Promise<CredentialStatus> {
    this.stored = key.length > 0;
    return this.status();
  }

  async clear(): Promise<CredentialStatus> {
    this.stored = false;
    return this.status();
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A complete VillageBridge that runs inside the page: the real VillageController over an
 * in-memory store and the simulated agent runtime. Used automatically when there is no
 * `window.village` (a plain browser), so the whole view works without Electron.
 */
export class SimulatedBridge implements VillageBridge {
  private readonly controller: VillageController;
  private readonly ready: Promise<void>;
  private nextId = 1;

  constructor(scenario: Scenario) {
    const credentials = new PretendCredentials();
    const store = new InMemoryVillageStore();
    this.controller = new VillageController({
      store,
      runtime: new SimulatedAgentRuntime(browserTimer, () => credentials.hasKey),
      credentials,
      workspaces: { provision: async (id) => `/simulated/villagers/${id}/workspace` },
      clock: systemClock,
      newId: () => `sim-${this.nextId++}`,
      reportError: (message, error) => console.error(message, error),
    });
    this.ready = this.seed(store, scenario).then(() => this.controller.start()).then(() => this.play(scenario));
  }

  async getSnapshot(): Promise<AppSnapshot> {
    await this.ready;
    return this.controller.getSnapshot();
  }

  async sendPrompt(villagerId: VillagerId, text: string): Promise<void> {
    await this.ready;
    return this.controller.sendPrompt(villagerId, text);
  }

  async resolvePermission(villagerId: VillagerId, requestId: PermissionRequestId, decision: PermissionDecision): Promise<void> {
    await this.ready;
    return this.controller.resolvePermission(villagerId, requestId, decision);
  }

  async interrupt(villagerId: VillagerId): Promise<void> {
    await this.ready;
    return this.controller.interrupt(villagerId);
  }

  async wake(villagerId: VillagerId): Promise<void> {
    await this.ready;
    return this.controller.wake(villagerId);
  }

  async markResultSeen(villagerId: VillagerId): Promise<void> {
    await this.ready;
    return this.controller.markResultSeen(villagerId);
  }

  async updateVillager(villagerId: VillagerId, patch: VillagerPatch): Promise<void> {
    await this.ready;
    return this.controller.updateVillager(villagerId, patch);
  }

  async setApiKey(key: string): Promise<CredentialStatus> {
    await this.ready;
    return this.controller.setApiKey(key);
  }

  async clearApiKey(): Promise<CredentialStatus> {
    await this.ready;
    return this.controller.clearApiKey();
  }

  onAgentEvent(listener: AgentEventListener): () => void {
    return this.controller.onAgentEvent(listener);
  }

  onSnapshot(listener: (snapshot: AppSnapshot) => void): () => void {
    return this.controller.onSnapshot(listener);
  }

  /** Puts a saved villager in the store before the controller loads it. */
  private async seed(store: InMemoryVillageStore, scenario: Scenario): Promise<void> {
    const seeded: readonly Scenario[] = ['dormant', 'dormant-old', 'dormant-long', 'claude-no-key', 'long-history'];
    if (!seeded.includes(scenario)) {
      return;
    }
    const now = Date.now();
    const lastActive = new Date(now - (scenario === 'dormant-old' ? 30 : scenario === 'long-history' ? 0 : 2) * DAY_MS).toISOString();
    const id = 'pip';
    // A saved session makes the villager load asleep; without one it loads awake.
    const asleep = scenario === 'dormant' || scenario === 'dormant-old' || scenario === 'dormant-long';
    const profile: VillagerProfile = {
      id,
      ...FIRST_VILLAGER,
      ...(scenario === 'claude-no-key' ? { providerId: 'claude' as const } : {}),
      ...(asleep ? { sessionId: 'simulated-saved-session' } : {}),
      workspaceDir: `/simulated/villagers/${id}/workspace`,
      createdAt: new Date(now - 60 * DAY_MS).toISOString(),
      lastActiveAt: lastActive,
    };
    await store.saveProfile(profile);
    const journal: JournalEntry[] =
      scenario === 'long-history' || scenario === 'dormant-long' ? longHistory(now) : scenario === 'claude-no-key' ? [] : shortHistory(lastActive);
    if (journal.length > 0) {
      await store.appendJournal(id, journal);
    }
  }

  /** Drives the village into the requested state after start-up. */
  private async play(scenario: Scenario): Promise<void> {
    const first = (await this.controller.getSnapshot()).villagers[0];
    if (!first) {
      return;
    }
    const prompts: Partial<Record<Scenario, string>> = {
      working: 'Summarise the project notes',
      'waiting-approval': 'Please run the tests',
      'has-result': 'Say hello',
    };
    const prompt = prompts[scenario];
    if (prompt) {
      await this.controller.sendPrompt(first.profile.id, prompt);
    }
  }
}
