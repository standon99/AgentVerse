import { describe, expect, it } from 'vitest';
import type {
  AgentEvent,
  AgentEventListener,
  AgentRuntimeApi,
  CredentialStatus,
  PermissionDecision,
  VillagerProfile,
} from '@agent-village/protocol';
import type { CredentialManager } from './ports.js';
import { InMemoryVillageStore } from './village-store.js';
import { FIRST_VILLAGER, VILLAGER_DEFAULTS, VillageController, type Population } from './village-controller.js';
import { LOOK_PRESETS } from './looks.js';

/** A world with the given inhabitants; records who was adopted into it. */
class FakePopulation implements Population {
  readonly adopted: string[] = [];
  constructor(private readonly people: { id: string; name: string }[] = [{ id: 'id1', name: 'Pip' }]) {}
  inhabitants(): readonly { id: string; name: string }[] {
    return this.people;
  }
  adopt(profile: { id: string; name: string }): void {
    this.adopted.push(profile.id);
    this.people.push({ id: profile.id, name: profile.name });
  }
}

class FakeRuntime implements AgentRuntimeApi {
  readonly prompts: { profile: VillagerProfile; prompt: string }[] = [];
  readonly resolutions: { id: string; decision: PermissionDecision }[] = [];
  private readonly listeners = new Set<AgentEventListener>();
  rejectNext: Error | undefined;

  async sendPrompt(profile: VillagerProfile, prompt: string): Promise<void> {
    if (this.rejectNext) {
      throw this.rejectNext;
    }
    this.prompts.push({ profile, prompt });
  }
  resolvePermission(_villagerId: string, requestId: string, decision: PermissionDecision): void {
    this.resolutions.push({ id: requestId, decision });
  }
  async interrupt(): Promise<void> {}
  readonly slept: string[] = [];
  async sleep(villagerId: string): Promise<void> {
    this.slept.push(villagerId);
  }
  isBusy(): boolean {
    return false;
  }
  onEvent(listener: AgentEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  async dispose(): Promise<void> {}
  emit(event: AgentEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}

class FakeCredentials implements CredentialManager {
  private status_: CredentialStatus = { hasApiKey: false, encryptionAvailable: true };
  async status(): Promise<CredentialStatus> {
    return this.status_;
  }
  async save(): Promise<CredentialStatus> {
    this.status_ = { ...this.status_, hasApiKey: true };
    return this.status_;
  }
  async clear(): Promise<CredentialStatus> {
    this.status_ = { ...this.status_, hasApiKey: false };
    return this.status_;
  }
}

function setup(store = new InMemoryVillageStore(), credentials: CredentialManager = new FakeCredentials()) {
  let n = 0;
  const runtime = new FakeRuntime();
  const provisioned: string[] = [];
  const controller = new VillageController({
    store,
    runtime,
    credentials,
    workspaces: {
      provision: async (id) => {
        provisioned.push(id);
        return `/data/villagers/${id}/workspace`;
      },
    },
    clock: { now: () => new Date('2026-12-05T10:00:00Z') },
    newId: () => `id${++n}`,
    reportError: () => {},
  });
  return { controller, runtime, store, provisioned };
}

describe('VillageController', () => {
  it('creates a profile for every inhabitant on first launch, each with its own look', async () => {
    const { controller, store, provisioned } = setup();
    await controller.start(new FakePopulation([{ id: 'id1', name: 'Pip' }, { id: 'mia', name: 'Mia' }, { id: 'otto', name: 'Otto' }]));
    const snapshot = await controller.getSnapshot();
    expect(snapshot.villagers).toHaveLength(3);
    const pip = snapshot.villagers[0]!;
    expect(pip.profile).toMatchObject({ ...FIRST_VILLAGER, workspaceDir: '/data/villagers/id1/workspace' });
    expect(pip.activity).toBe('idle');
    const looks = snapshot.villagers.map((v) => v.profile.look?.preset);
    expect(new Set(looks).size).toBe(3);
    expect(looks.every((look) => (LOOK_PRESETS as readonly (string | undefined)[]).includes(look))).toBe(true);
    expect(provisioned).toEqual(expect.arrayContaining(['id1', 'mia', 'otto']));
    expect(await store.loadProfiles()).toHaveLength(3);
  });

  it('moves a saved villager with no place in the world into it, and gives it a look', async () => {
    const store = new InMemoryVillageStore();
    await store.saveProfile({ id: 'old-pip', ...FIRST_VILLAGER, workspaceDir: '/w', createdAt: '2026-01-01T00:00:00Z', lastActiveAt: '2026-01-01T00:00:00Z' });
    const { controller } = setup(store);
    const population = new FakePopulation([{ id: 'mia', name: 'Mia' }]);
    await controller.start(population);
    expect(population.adopted).toEqual(['old-pip']);
    const ids = (await controller.getSnapshot()).villagers.map((v) => v.profile.id);
    expect(ids).toEqual(['old-pip', 'mia']);
    expect((await store.loadProfiles()).find((p) => p.id === 'old-pip')?.look).toBeDefined();
  });

  it('starts a villager with a saved session as dormant', async () => {
    const store = new InMemoryVillageStore();
    await store.saveProfile({
      id: 'old',
      ...FIRST_VILLAGER,
      workspaceDir: '/w',
      sessionId: 's1',
      createdAt: '2026-01-01T00:00:00Z',
      lastActiveAt: '2026-01-01T00:00:00Z',
    });
    const { controller, runtime } = setup(store);
    await controller.start(new FakePopulation());
    expect((await controller.getSnapshot()).villagers[0]?.activity).toBe('dormant');
    await controller.wake('old');
    expect((await controller.getSnapshot()).villagers[0]?.activity).toBe('idle');
    expect(runtime.prompts).toEqual([]);
  });

  it('journals the prompt, calls the runtime and persists agent events', async () => {
    const { controller, runtime, store } = setup();
    await controller.start(new FakePopulation());
    const snapshots: string[] = [];
    controller.onSnapshot((s) => snapshots.push(s.villagers[0]!.activity));
    const forwarded: AgentEvent[] = [];
    controller.onAgentEvent((e) => forwarded.push(e));

    await controller.sendPrompt('id1', '  hello  ');
    expect(runtime.prompts[0]?.prompt).toBe('hello');

    runtime.emit({ type: 'turn-started', villagerId: 'id1' });
    runtime.emit({ type: 'session', villagerId: 'id1', sessionId: 'sess' });
    runtime.emit({ type: 'text-delta', villagerId: 'id1', text: 'Hi' });
    runtime.emit({ type: 'message', villagerId: 'id1', text: 'Hi there' });
    runtime.emit({ type: 'turn-finished', villagerId: 'id1', result: { status: 'completed' } });
    await controller.stop();

    expect(forwarded).toHaveLength(5);
    expect(snapshots.at(-1)).toBe('has-result');
    const journal = await store.loadJournal('id1');
    expect(journal.map((e) => e.role)).toEqual(['user', 'assistant']);
    expect((await store.loadProfiles())[0]?.sessionId).toBe('sess');
  });

  it('carries running subagents in snapshots, never journals them, and clears them when the turn ends', async () => {
    const { controller, runtime, store } = setup();
    await controller.start(new FakePopulation());
    await controller.sendPrompt('id1', 'delegate it');
    runtime.emit({ type: 'turn-started', villagerId: 'id1' });
    runtime.emit({ type: 'subagent-started', villagerId: 'id1', subagentId: 'a1', title: 'Survey', subagentType: 'Explore' });
    runtime.emit({ type: 'subagent-started', villagerId: 'id1', subagentId: 'a2', title: 'Test' });
    for (let i = 1; i <= 7; i++) runtime.emit({ type: 'subagent-activity', villagerId: 'id1', subagentId: 'a1', text: `Step ${i}` });
    runtime.emit({ type: 'subagent-activity', villagerId: 'id1', subagentId: 'unknown', text: 'ignored' });

    let pip = (await controller.getSnapshot()).villagers[0]!;
    expect(pip.subagents).toEqual([
      { id: 'a1', title: 'Survey', subagentType: 'Explore', startedAt: '2026-12-05T10:00:00.000Z', activity: ['Step 3', 'Step 4', 'Step 5', 'Step 6', 'Step 7'] },
      { id: 'a2', title: 'Test', startedAt: '2026-12-05T10:00:00.000Z', activity: [] },
    ]);

    runtime.emit({ type: 'subagent-finished', villagerId: 'id1', subagentId: 'a1' });
    pip = (await controller.getSnapshot()).villagers[0]!;
    expect(pip.subagents?.map((s) => s.id)).toEqual(['a2']);

    // The provider may not finish a helper before the turn ends; the turn's end clears it anyway.
    runtime.emit({ type: 'turn-finished', villagerId: 'id1', result: { status: 'interrupted' } });
    await controller.stop();
    pip = (await controller.getSnapshot()).villagers[0]!;
    expect(pip.subagents).toBeUndefined();
    expect('subagents' in pip).toBe(false);
    const journal = await store.loadJournal('id1');
    expect(journal.map((e) => e.text)).toEqual(['delegate it', 'Interrupted.']);
  });

  it('notes a runtime refusal in the journal instead of throwing', async () => {
    const { controller, runtime } = setup();
    await controller.start(new FakePopulation());
    runtime.rejectNext = new Error('no key');
    await expect(controller.sendPrompt('id1', 'go')).resolves.toBeUndefined();
    const journal = (await controller.getSnapshot()).villagers[0]!.journal;
    expect(journal.at(-1)?.text).toBe('Could not start: no key');
  });

  it('refuses a second prompt while working', async () => {
    const { controller, runtime } = setup();
    await controller.start(new FakePopulation());
    runtime.emit({ type: 'turn-started', villagerId: 'id1' });
    await controller.sendPrompt('id1', 'more');
    expect(runtime.prompts).toEqual([]);
  });

  it('rejects empty names in profile patches', async () => {
    const { controller } = setup();
    await controller.start(new FakePopulation());
    await controller.updateVillager('id1', { name: '   ', trust: 'ask-always' });
    const profile = (await controller.getSnapshot()).villagers[0]!.profile;
    expect(profile.name).toBe('Pip');
    expect(profile.trust).toBe('ask-always');
  });

  it('updates credential status in snapshots', async () => {
    const { controller } = setup();
    await controller.start(new FakePopulation());
    const status = await controller.setApiKey('sk-test');
    expect(status.hasApiKey).toBe(true);
    expect((await controller.getSnapshot()).credentials.hasApiKey).toBe(true);
  });

  /** A key store whose first answer waits, as the macOS Keychain does behind its permission prompt. */
  function slowCredentials() {
    let answer: (status: CredentialStatus) => void = () => {};
    const waiting = new Promise<CredentialStatus>((resolve) => { answer = resolve; });
    const stored: CredentialStatus = { hasApiKey: true, encryptionAvailable: true };
    const credentials: CredentialManager = { status: () => waiting, save: async () => stored, clear: async () => ({ ...stored, hasApiKey: false }) };
    return { credentials, answer };
  }

  it('starts without waiting for the key store, and sends a fresh snapshot when it answers', async () => {
    const { credentials, answer } = slowCredentials();
    const { controller } = setup(new InMemoryVillageStore(), credentials);
    await controller.start(new FakePopulation());
    expect((await controller.getSnapshot()).credentials).toEqual({ hasApiKey: false, encryptionAvailable: false });
    const seen: boolean[] = [];
    controller.onSnapshot((snapshot) => seen.push(snapshot.credentials.hasApiKey));
    answer({ hasApiKey: true, encryptionAvailable: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toEqual([true]);
    expect((await controller.getSnapshot()).credentials).toEqual({ hasApiKey: true, encryptionAvailable: true });
  });

  it('names a conversation after its first prompt, keeps the name, and saves it', async () => {
    const { controller, store } = setup();
    await controller.start(new FakePopulation());
    await controller.sendPrompt('id1', 'Summarise the project notes. Briefly.');
    await controller.sendPrompt('id1', 'Something else entirely');
    await controller.stop();
    expect((await controller.getSnapshot()).villagers[0]?.profile.chatTitle).toEqual({ text: 'Summarise the project notes', source: 'automatic' });
    expect((await store.loadProfiles())[0]?.chatTitle).toEqual({ text: 'Summarise the project notes', source: 'automatic' });
  });

  it('keeps a title the user typed over later prompts, and cleans it', async () => {
    const { controller } = setup();
    await controller.start(new FakePopulation());
    await controller.updateVillager('id1', { chatTitle: '   The   big refactor  ' });
    await controller.sendPrompt('id1', 'Fix the login bug');
    expect((await controller.getSnapshot()).villagers[0]?.profile.chatTitle).toEqual({ text: 'The big refactor', source: 'manual' });
    await controller.updateVillager('id1', { chatTitle: '' });
    expect((await controller.getSnapshot()).villagers[0]?.profile.chatTitle).toEqual({ text: 'Fix the login bug', source: 'automatic' });
  });

  it('changes a look through the update path, but only to a look this build knows', async () => {
    const { controller } = setup();
    await controller.start(new FakePopulation());
    await controller.updateVillager('id1', { look: { preset: 'wizard' } });
    expect((await controller.getSnapshot()).villagers[0]?.profile.look).toEqual({ preset: 'wizard' });
    await controller.updateVillager('id1', { look: { preset: 'dragon' } });
    expect((await controller.getSnapshot()).villagers[0]?.profile.look).toEqual({ preset: 'wizard' });
  });

  it('loads profiles saved before chat titles, naming old conversations after their first prompt', async () => {
    const store = new InMemoryVillageStore();
    const saved = { ...FIRST_VILLAGER, workspaceDir: '/w', look: { preset: 'farmer' }, createdAt: '2026-01-01T00:00:00Z', lastActiveAt: '2026-01-01T00:00:00Z' };
    await store.saveProfile({ id: 'talked', ...saved });
    await store.saveProfile({ id: 'quiet', ...saved, name: 'Mia' });
    await store.appendJournal('talked', [{ id: 'j1', at: '2026-01-01T00:00:00Z', role: 'user', text: 'Plan the harvest festival.' }]);
    const { controller } = setup(store);
    await controller.start(new FakePopulation([]));
    const profiles = new Map((await controller.getSnapshot()).villagers.map((v) => [v.profile.id, v.profile]));
    expect(profiles.get('talked')?.chatTitle).toEqual({ text: 'Plan the harvest festival', source: 'automatic' });
    expect(profiles.get('quiet')?.chatTitle).toBeUndefined();
    expect((await store.loadProfiles()).find((p) => p.id === 'talked')?.chatTitle?.text).toBe('Plan the harvest festival');
  });

  it('gives a newcomer a profile with defaults, a fresh id and a look nobody wears', async () => {
    const { controller, store, provisioned } = setup();
    await controller.start(new FakePopulation([{ id: 'mia', name: 'Mia' }]));
    const snapshots: number[] = [];
    controller.onSnapshot((s) => snapshots.push(s.villagers.length));
    const id = controller.newVillagerId();
    const view = await controller.welcome({ id, name: 'Otto' });
    await controller.stop();
    expect(view.profile).toMatchObject({ id, name: 'Otto', ...VILLAGER_DEFAULTS });
    expect(VILLAGER_DEFAULTS).toMatchObject({ providerId: 'simulated', trust: 'ask-risky' });
    expect(view.activity).toBe('idle');
    const mia = (await controller.getSnapshot()).villagers.find((v) => v.profile.id === 'mia')!;
    expect(view.profile.look?.preset).not.toBe(mia.profile.look?.preset);
    expect(snapshots).toEqual([2]);
    expect(provisioned).toContain(id);
    expect((await store.loadProfiles()).map((p) => p.id)).toContain(id);
  });

  it('refuses to remove a villager mid-turn or the last one, with a reason', async () => {
    const { controller, runtime } = setup();
    await controller.start(new FakePopulation([{ id: 'mia', name: 'Mia' }, { id: 'otto', name: 'Otto' }]));
    runtime.emit({ type: 'turn-started', villagerId: 'mia' });
    expect(controller.removalRefusal('mia')).toContain('Mia is in the middle of a task');
    runtime.emit({ type: 'permission-request', villagerId: 'mia', request: { id: 'p1', toolName: 'Bash', summary: 'Run: ls', risk: 'risky' } });
    expect(controller.removalRefusal('mia')).toContain('middle of a task');
    expect(controller.removalRefusal('otto')).toBeUndefined();
    expect(controller.removalRefusal('nobody')).toBe('There is no such villager.');
    await controller.archive('otto');
    expect(controller.removalRefusal('mia')).toContain('Mia is the last villager');
  });

  it('archives the profile and journal of a villager who leaves, deleting nothing', async () => {
    const { controller, runtime, store } = setup();
    await controller.start(new FakePopulation([{ id: 'mia', name: 'Mia' }, { id: 'otto', name: 'Otto' }]));
    await controller.sendPrompt('mia', 'Plant the beans');
    const snapshots: string[][] = [];
    controller.onSnapshot((s) => snapshots.push(s.villagers.map((v) => v.profile.id)));
    const profile = await controller.archive('mia');
    expect(profile.name).toBe('Mia');
    expect(snapshots).toEqual([['otto']]);
    expect(runtime.slept).toEqual(['mia']);
    expect((await store.loadProfiles()).map((p) => p.id)).toEqual(['otto']);
    expect(await store.loadJournal('mia')).toEqual([]);
    const archived = await store.loadArchivedVillagers();
    expect(archived).toEqual([{ profile: expect.objectContaining({ id: 'mia', name: 'Mia', chatTitle: { text: 'Plant the beans', source: 'automatic' } }), archivedAt: '2026-12-05T10:00:00.000Z' }]);
    expect((await store.loadArchivedJournal('mia')).map((e) => e.text)).toEqual(['Plant the beans']);
    // Late events for the villager who left change nothing.
    runtime.emit({ type: 'turn-started', villagerId: 'mia' });
    expect((await controller.getSnapshot()).villagers.map((v) => v.profile.id)).toEqual(['otto']);
  });

  it('keeps a key cleared during startup when the key store answers late', async () => {
    const { credentials, answer } = slowCredentials();
    const { controller } = setup(new InMemoryVillageStore(), credentials);
    await controller.start(new FakePopulation());
    await controller.clearApiKey();
    answer({ hasApiKey: true, encryptionAvailable: true });
    await Promise.resolve();
    await Promise.resolve();
    expect((await controller.getSnapshot()).credentials.hasApiKey).toBe(false);
  });
});
