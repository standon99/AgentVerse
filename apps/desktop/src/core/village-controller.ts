import type { KeyProvider } from '@agentverse/protocol';
import {
  DEFAULT_CLAUDE_MODEL,
  type AgentEvent,
  type AgentEventListener,
  type AgentRuntimeApi,
  type AppSnapshot,
  type CredentialStatus,
  type ImportOrigin,
  type JournalEntry,
  type PermissionDecision,
  type ProviderId,
  type PermissionRequestId,
  namesPhrase,
  type ShareContextReply,
  type SharedContextNote,
  type VillageBridge,
  type VillagerId,
  type VillagerPatch,
  type VillagerProfile,
  type VillagerView,
} from '@agentverse/protocol';
import { briefingNote, conversationTitle, hasConversation } from './briefing-note.js';
import { importedJournal, importedNote, originKey, type ImportedMessage, type KnownImports } from './chat-import/imported-conversation.js';
import { automaticChatTitle, cleanManualChatTitle } from './chat-title.js';
import { LOOK_PRESETS, pickLook } from './looks.js';
import { composePrompt, contextFromField, senderNames } from './pending-context.js';
import type { Clock, CredentialManager, IdGenerator, WorkspaceProvisioner } from './ports.js';
import type { VillageStore } from './village-store.js';
import { villagerReducer, type Reduction, type VillagerInput } from './villager-reducer.js';

export interface VillageControllerDeps {
  readonly store: VillageStore;
  readonly runtime: AgentRuntimeApi;
  readonly credentials: CredentialManager;
  readonly workspaces: WorkspaceProvisioner;
  readonly clock: Clock;
  readonly newId: IdGenerator;
  /** Where storage failures are reported. They never stop the village. */
  readonly reportError: (message: string, error: unknown) => void;
  /** The village library's block for a villager's next turn; undefined when it does not share the library. */
  readonly library?: { contextFor(profile: VillagerProfile): string | undefined };
}

/** Settings every new villager starts with: the free simulated agent, asking before risky actions. */
export const VILLAGER_DEFAULTS = {
  providerId: 'simulated',
  trust: 'ask-risky',
  model: DEFAULT_CLAUDE_MODEL,
} as const satisfies Pick<VillagerProfile, 'providerId' | 'trust' | 'model'>;

/** The single villager of milestone 0. Kept for the browser preview's seeded scenarios and tests. */
export const FIRST_VILLAGER = { name: 'Pip', ...VILLAGER_DEFAULTS } as const satisfies Pick<VillagerProfile, 'name' | 'providerId' | 'trust' | 'model'>;

/**
 * Who lives in the world, and how to give a saved villager a place in it. Every villager in the
 * world can be talked to, so there is exactly one profile per inhabitant, sharing its id.
 */
export interface Population {
  inhabitants(): readonly { readonly id: VillagerId; readonly name: string }[];
  /** A saved profile with no inhabitant (from before the world existed) moves into the world. */
  adopt(profile: Pick<VillagerProfile, 'id' | 'name'>): void;
}

const MAX_NAME_LENGTH = 40;

/** A conversation from elsewhere, as a newly moved-in villager receives it. */
export interface ImportedVillager {
  readonly title: string;
  /** Oldest first; only the most recent are kept. */
  readonly messages: readonly ImportedMessage[];
  readonly origin: ImportOrigin;
  /** Where it came from, as the pending note names it ("Claude Code"). */
  readonly sourceName: string;
  readonly provider: ProviderId;
  /** Continue this session in this folder, rather than starting afresh in the village workspace. */
  readonly resume?: { readonly sessionId: string; readonly workspaceDir: string };
  /** The journal line that says where the villager came from. */
  readonly line: string;
}

/**
 * Owns the villagers' state. Applies agent events and user actions through the pure reducer,
 * persists what changed, talks to the agent runtime, and pushes snapshots to whoever listens.
 *
 * It implements the same `VillageBridge` the view uses, so the IPC router is a thin adapter and
 * the browser preview can run this exact class against a simulated runtime.
 */
export class VillageController implements VillageBridge {
  private readonly views = new Map<VillagerId, VillagerView>();
  private credentialStatus: CredentialStatus = { anthropic: false, openai: false, encryptionAvailable: false };
  /** Counts saves and clears, so a late answer to the launch-time status check cannot overwrite them. */
  private credentialChanges = 0;
  private readonly snapshotListeners = new Set<(snapshot: AppSnapshot) => void>();
  private readonly eventListeners = new Set<AgentEventListener>();
  private unsubscribeRuntime: (() => void) | undefined;
  /** Writes are chained so journal lines land in the order they happened. */
  private persistQueue: Promise<void> = Promise.resolve();
  /** Villagers whose prompt is being handed to the runtime, so a note shared meanwhile is refused rather than lost. */
  private readonly sending = new Set<VillagerId>();

  constructor(private readonly deps: VillageControllerDeps) {}

  /**
   * Loads the villagers: one profile per inhabitant of the world, creating profiles for townsfolk
   * nobody has talked to yet and moving saved villagers without a place into the world. Call once.
   */
  async start(population: Population): Promise<void> {
    const profiles = await this.deps.store.loadProfiles();
    const known = new Set(profiles.map((p) => p.id));
    for (const profile of profiles) {
      if (!population.inhabitants().some((i) => i.id === profile.id)) {
        population.adopt(profile);
      }
      if (!profile.look) {
        // Saved before villagers had looks.
        profile.look = pickLook(profiles.map((p) => p.look));
        await this.deps.store.saveProfile(profile);
      }
    }
    for (const inhabitant of population.inhabitants()) {
      if (!known.has(inhabitant.id)) {
        const profile = await this.createVillager(inhabitant, profiles);
        await this.deps.store.saveProfile(profile);
        profiles.push(profile);
      }
    }
    for (const profile of profiles) {
      // Make sure the folder still exists; the user may have deleted it between launches.
      await this.deps.workspaces.provision(profile.id);
      const journal = await this.deps.store.loadJournal(profile.id);
      if (!profile.chatTitle) {
        // Conversations from before chat titles existed are named after their first prompt.
        const title = automaticChatTitle(journal);
        if (title) {
          profile.chatTitle = title;
          await this.deps.store.saveProfile(profile);
        }
      }
      // Nothing is running at launch. A saved session means there is something to resume.
      this.views.set(profile.id, { profile, activity: profile.sessionId ? 'dormant' : 'idle', journal, ...contextFromField(profile) });
    }
    this.readCredentialStatus();
    this.unsubscribeRuntime = this.deps.runtime.onEvent((event) => this.handleAgentEvent(event));
    this.emitSnapshot();
  }

  /** Stops listening to the runtime and waits for pending writes. Does not dispose the runtime. */
  async stop(): Promise<void> {
    this.unsubscribeRuntime?.();
    this.unsubscribeRuntime = undefined;
    await this.persistQueue;
  }

  async getSnapshot(): Promise<AppSnapshot> {
    return this.snapshot();
  }

  async sendPrompt(villagerId: VillagerId, text: string): Promise<void> {
    const prompt = text.trim();
    const view = this.requireView(villagerId);
    if (prompt.length === 0) {
      return;
    }
    if (view.activity === 'working' || view.activity === 'waiting-approval') {
      this.apply(villagerId, { source: 'user', action: { type: 'system-note', text: `${view.profile.name} is busy. Interrupt the current task first.` } });
      return;
    }
    this.apply(villagerId, { source: 'user', action: { type: 'prompt-sent', text: prompt } });
    const profile = this.requireView(villagerId).profile;
    // The agent gets the shared notes before the user's text; the journal keeps only the text.
    const notes = profile.pendingContext ?? [];
    this.sending.add(villagerId);
    try {
      // A copy, so the runtime can never mutate the controller's state.
      await this.deps.runtime.sendPrompt({ ...profile }, composePrompt(notes, prompt, this.deps.library?.contextFor(profile)));
      if (notes.length > 0) {
        // Only once the agent has it: a prompt that could not start leaves the notes for the next try.
        this.apply(villagerId, { source: 'user', action: { type: 'context-used', line: `Used the context ${namesPhrase(senderNames(notes))} shared` } });
      }
    } catch (error) {
      // The journal is where the user looks for what happened, so the failure goes there
      // instead of rejecting into the view.
      this.apply(villagerId, { source: 'user', action: { type: 'system-note', text: `Could not start: ${describeError(error)}` } });
    } finally {
      this.sending.delete(villagerId);
    }
  }

  async shareContext(fromId: VillagerId, toId: VillagerId): Promise<ShareContextReply> {
    const teller = this.views.get(fromId);
    const listener = this.views.get(toId);
    if (!teller || !listener) {
      return { ok: false, reason: 'There is no such villager.' };
    }
    if (fromId === toId) {
      return { ok: false, reason: `${teller.profile.name} cannot share context with itself.` };
    }
    const tellerName = teller.profile.name;
    const listenerName = listener.profile.name;
    if (!hasConversation(teller.journal)) {
      return { ok: false, reason: `${tellerName} has no conversation yet, so there is nothing to share.` };
    }
    // A prompt already on its way would not see the note, so it would sit there unused and look as if it had been.
    if (listener.activity === 'working' || listener.activity === 'waiting-approval' || this.sending.has(toId)) {
      return { ok: false, reason: `${listenerName} is busy with a task. Share again when it has finished.` };
    }
    const note: SharedContextNote = {
      fromId,
      fromName: tellerName,
      title: conversationTitle(teller.journal),
      text: briefingNote(tellerName, teller.journal),
      sharedAt: this.deps.clock.now().toISOString(),
    };
    const line = `${tellerName} shared their context with ${listenerName}`;
    this.apply(toId, { source: 'user', action: { type: 'context-received', note, line } });
    this.apply(fromId, { source: 'user', action: { type: 'system-note', text: line } });
    return { ok: true };
  }

  async discardContext(villagerId: VillagerId): Promise<void> {
    this.requireView(villagerId);
    this.apply(villagerId, { source: 'user', action: { type: 'context-discarded' } });
  }

  async resolvePermission(villagerId: VillagerId, requestId: PermissionRequestId, decision: PermissionDecision): Promise<void> {
    this.requireView(villagerId);
    // The state change arrives as a permission-resolved event from the runtime.
    this.deps.runtime.resolvePermission(villagerId, requestId, decision);
  }

  async interrupt(villagerId: VillagerId): Promise<void> {
    this.requireView(villagerId);
    await this.deps.runtime.interrupt(villagerId);
  }

  async wake(villagerId: VillagerId): Promise<void> {
    this.apply(villagerId, { source: 'user', action: { type: 'wake' } });
  }

  async markResultSeen(villagerId: VillagerId): Promise<void> {
    this.apply(villagerId, { source: 'user', action: { type: 'result-seen' } });
  }

  async updateVillager(villagerId: VillagerId, patch: VillagerPatch): Promise<void> {
    this.requireView(villagerId);
    this.apply(villagerId, { source: 'user', action: { type: 'profile-patched', patch: sanitizePatch(patch) } });
  }

  async setApiKey(provider: KeyProvider, key: string): Promise<CredentialStatus> {
    this.credentialChanges++;
    this.credentialStatus = await this.deps.credentials.save(provider, key.trim());
    this.emitSnapshot();
    return this.credentialStatus;
  }

  async clearApiKey(provider: KeyProvider): Promise<CredentialStatus> {
    this.credentialChanges++;
    this.credentialStatus = await this.deps.credentials.clear(provider);
    this.emitSnapshot();
    return this.credentialStatus;
  }

  onAgentEvent(listener: AgentEventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onSnapshot(listener: (snapshot: AppSnapshot) => void): () => void {
    this.snapshotListeners.add(listener);
    return () => this.snapshotListeners.delete(listener);
  }

  /** A villager's profile as it is now, for the library's checks. Read-only for callers. */
  profile(villagerId: VillagerId): VillagerProfile | undefined {
    return this.views.get(villagerId)?.profile;
  }

  profiles(): readonly VillagerProfile[] {
    return [...this.views.values()].map((view) => view.profile);
  }

  // ---- The town register: who moves in and who leaves -------------------------------------

  /** A fresh id for someone about to move into the world. Never reused, so an archive is never overwritten. */
  newVillagerId(): VillagerId {
    return this.deps.newId();
  }

  /** Gives someone who has just moved into the world a profile, with a look nobody wears yet if one is free. */
  async welcome(inhabitant: { readonly id: VillagerId; readonly name: string }): Promise<VillagerView> {
    const profile = await this.createVillager(inhabitant, [...this.views.values()].map((v) => v.profile));
    const view: VillagerView = { profile, activity: 'idle', journal: [] };
    this.views.set(profile.id, view);
    // If this save fails, the next launch makes a profile for the inhabitant again.
    this.queued(() => this.deps.store.saveProfile(profile)).catch((error: unknown) => this.deps.reportError(`Could not save villager ${profile.id}`, error));
    this.emitSnapshot();
    return view;
  }

  /** Why this villager cannot leave the village right now, or undefined when it can. */
  removalRefusal(villagerId: VillagerId): string | undefined {
    const view = this.views.get(villagerId);
    if (!view) {
      return 'There is no such villager.';
    }
    const name = view.profile.name;
    if (this.views.size <= 1) {
      return `${name} is the last villager, and the village needs someone to talk to.`;
    }
    if (view.activity === 'working' || view.activity === 'waiting-approval' || this.deps.runtime.isBusy(villagerId)) {
      return `${name} is in the middle of a task. Stop it or let it finish, then try again.`;
    }
    return undefined;
  }

  /**
   * Takes a villager out of the village's conversations and archives its profile and journal,
   * after any writes still on their way. Its live agent process, if any, is closed. Check
   * `removalRefusal` first; the world is the caller's to update.
   */
  async archive(villagerId: VillagerId): Promise<VillagerProfile> {
    const { profile } = this.requireView(villagerId);
    this.views.delete(villagerId);
    this.emitSnapshot();
    await this.deps.runtime.sleep(villagerId).catch((error: unknown) => this.deps.reportError(`Could not close the agent of ${villagerId}`, error));
    const archivedAt = this.deps.clock.now().toISOString();
    // A failure leaves the profile in the village's list, so the villager simply returns at the next launch.
    await this.queued(() => this.deps.store.archiveVillager(villagerId, archivedAt)).catch((error: unknown) =>
      this.deps.reportError(`Could not archive villager ${villagerId}`, error),
    );
    return profile;
  }

  /**
   * Every conversation already in the village, so it is not imported twice: the saved session ids
   * and import origins of every villager, living or archived.
   */
  async knownImports(): Promise<KnownImports> {
    const archived = await this.deps.store.loadArchivedVillagers().catch((error: unknown) => {
      this.deps.reportError('Could not read the archived villagers', error);
      return [];
    });
    const profiles = [...[...this.views.values()].map((view) => view.profile), ...archived.map((entry) => entry.profile)];
    const sessionIds = new Set<string>();
    const origins = new Set<string>();
    for (const profile of profiles) {
      if (typeof profile.sessionId === 'string') sessionIds.add(profile.sessionId);
      if (profile.importedFrom) origins.add(originKey(profile.importedFrom));
    }
    return { sessionIds, origins };
  }

  /**
   * Gives a villager who has just moved in the history of a conversation from elsewhere: its
   * recent messages as the journal, its title, where it came from, and the claude agent. With
   * `resume`, the villager continues that session in its folder and starts out asking before
   * everything; otherwise the recent exchanges wait as pending context for its first prompt.
   */
  async moveInImported(villagerId: VillagerId, imported: ImportedVillager): Promise<VillagerView> {
    const view = this.requireView(villagerId);
    const now = this.deps.clock.now().toISOString();
    const history = importedJournal(imported.messages, this.deps.newId);
    const journal: JournalEntry[] = [...view.journal, ...history, { id: this.deps.newId(), at: now, role: 'system', text: imported.line }];
    const profile: VillagerProfile = {
      ...view.profile,
      providerId: imported.provider,
      chatTitle: { text: imported.title, source: 'automatic' },
      importedFrom: { source: imported.origin.source, id: imported.origin.id },
      lastActiveAt: now,
    };
    if (imported.resume) {
      profile.workspaceDir = imported.resume.workspaceDir;
      profile.sessionId = imported.resume.sessionId;
      profile.trust = 'ask-always';
    } else {
      const note = importedNote({ fromId: `import:${originKey(imported.origin)}`, fromName: imported.sourceName }, imported.title, history, now);
      if (note) profile.pendingContext = [note];
    }
    const next: VillagerView = { profile, activity: imported.resume ? 'dormant' : 'idle', journal, ...contextFromField(profile) };
    this.views.set(villagerId, next);
    const appended = journal.slice(view.journal.length);
    this.queued(async () => {
      await this.deps.store.saveProfile(profile);
      await this.deps.store.appendJournal(villagerId, appended);
    }).catch((error: unknown) => this.deps.reportError(`Could not save villager ${villagerId}`, error));
    this.emitSnapshot();
    return next;
  }

  /** Runs a storage step after every write before it, so writes to one file never interleave. */
  private queued(step: () => Promise<void>): Promise<void> {
    const run = this.persistQueue.then(step);
    this.persistQueue = run.catch(() => undefined);
    return run;
  }

  /** A profile for a townsperson nobody has talked to yet, not yet saved. Costs nothing until it is prompted. */
  private async createVillager(inhabitant: { readonly id: VillagerId; readonly name: string }, existing: readonly VillagerProfile[]): Promise<VillagerProfile> {
    const now = this.deps.clock.now().toISOString();
    return {
      id: inhabitant.id,
      name: inhabitant.name,
      ...VILLAGER_DEFAULTS,
      look: pickLook(existing.map((p) => p.look)),
      workspaceDir: await this.deps.workspaces.provision(inhabitant.id),
      createdAt: now,
      lastActiveAt: now,
    };
  }

  private handleAgentEvent(event: AgentEvent): void {
    for (const listener of this.eventListeners) {
      listener(event);
    }
    this.apply(event.villagerId, { source: 'agent', event });
  }

  private apply(villagerId: VillagerId, input: VillagerInput): void {
    const view = this.views.get(villagerId);
    if (!view) {
      return;
    }
    const reduction = villagerReducer(view, input, {
      now: this.deps.clock.now().toISOString(),
      newEntryId: this.deps.newId,
    });
    if (reduction.view === view) {
      return;
    }
    this.views.set(villagerId, reduction.view);
    this.persist(villagerId, reduction);
    this.emitSnapshot();
  }

  private persist(villagerId: VillagerId, reduction: Reduction): void {
    const { store } = this.deps;
    const profile = reduction.view.profile;
    const entries = reduction.appended;
    this.persistQueue = this.persistQueue
      .then(async () => {
        if (reduction.profileChanged) {
          await store.saveProfile(profile);
        }
        if (entries.length > 0) {
          await store.appendJournal(villagerId, entries);
        }
      })
      .catch((error: unknown) => this.deps.reportError(`Could not save villager ${villagerId}`, error));
  }

  private snapshot(): AppSnapshot {
    return { villagers: [...this.views.values()], credentials: this.credentialStatus };
  }

  /**
   * Asks whether a key is stored without holding up startup. On macOS the answer can wait on a
   * Keychain prompt, and the window must not wait with it: snapshots say "no key" until the answer
   * arrives, then a fresh one goes out.
   */
  private readCredentialStatus(): void {
    const changesBefore = this.credentialChanges;
    this.deps.credentials
      .status()
      .then((status) => {
        // The user saved or cleared a key meanwhile: that answer is newer than this one.
        if (this.credentialChanges !== changesBefore) return;
        this.credentialStatus = status;
        this.emitSnapshot();
      })
      .catch((error: unknown) => this.deps.reportError('Could not read whether an API key is stored', error));
  }

  private emitSnapshot(): void {
    const snapshot = this.snapshot();
    for (const listener of this.snapshotListeners) {
      listener(snapshot);
    }
  }

  private requireView(villagerId: VillagerId): VillagerView {
    const view = this.views.get(villagerId);
    if (!view) {
      throw new Error(`Unknown villager: ${villagerId}`);
    }
    return view;
  }
}

/** Drops fields that would leave a villager unusable, such as an empty name. */
function sanitizePatch(patch: VillagerPatch): VillagerPatch {
  const result: { -readonly [K in keyof VillagerPatch]: VillagerPatch[K] } = {};
  // Runs of spaces collapse, as the world does, so the profile and the world agree on the name.
  const name = patch.name?.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH);
  if (name) {
    result.name = name;
  }
  const model = patch.model?.trim();
  if (model) {
    result.model = model;
  }
  if (patch.providerId) {
    result.providerId = patch.providerId;
  }
  if (patch.local && typeof patch.local.baseUrl === 'string') {
    result.local = { baseUrl: patch.local.baseUrl.trim() };
  }
  if (patch.trust) {
    result.trust = patch.trust;
  }
  // Only looks this build can draw.
  if (patch.look && (LOOK_PRESETS as readonly string[]).includes(patch.look.preset)) {
    result.look = { preset: patch.look.preset };
  }
  if (patch.chatTitle !== undefined) {
    result.chatTitle = cleanManualChatTitle(patch.chatTitle);
  }
  if (typeof patch.sharesLibrary === 'boolean') {
    result.sharesLibrary = patch.sharesLibrary;
  }
  return result;
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
