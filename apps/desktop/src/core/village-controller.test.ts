import { describe, expect, it } from 'vitest';
import type {
  AgentEvent,
  AgentEventListener,
  AgentRuntimeApi,
  CredentialStatus,
  PermissionDecision,
  VillagerProfile,
} from '@agentverse/protocol';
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
  private status_: CredentialStatus = { anthropic: false, openai: false, encryptionAvailable: true };
  async status(): Promise<CredentialStatus> {
    return this.status_;
  }
  async save(): Promise<CredentialStatus> {
    this.status_ = { ...this.status_, anthropic: true, openai: false };
    return this.status_;
  }
  async clear(): Promise<CredentialStatus> {
    this.status_ = { ...this.status_, anthropic: false, openai: false };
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
    const status = await controller.setApiKey('anthropic', 'sk-test');
    expect(status.anthropic).toBe(true);
    expect((await controller.getSnapshot()).credentials.anthropic).toBe(true);
  });

  /** A key store whose first answer waits, as the macOS Keychain does behind its permission prompt. */
  function slowCredentials() {
    let answer: (status: CredentialStatus) => void = () => {};
    const waiting = new Promise<CredentialStatus>((resolve) => { answer = resolve; });
    const stored: CredentialStatus = { anthropic: true, openai: false, encryptionAvailable: true };
    const credentials: CredentialManager = { status: () => waiting, save: async () => stored, clear: async () => ({ ...stored, anthropic: false, openai: false }) };
    return { credentials, answer };
  }

  it('starts without waiting for the key store, and sends a fresh snapshot when it answers', async () => {
    const { credentials, answer } = slowCredentials();
    const { controller } = setup(new InMemoryVillageStore(), credentials);
    await controller.start(new FakePopulation());
    expect((await controller.getSnapshot()).credentials).toEqual({ anthropic: false, openai: false, encryptionAvailable: false });
    const seen: boolean[] = [];
    controller.onSnapshot((snapshot) => seen.push(snapshot.credentials.anthropic ?? false));
    answer({ anthropic: true, openai: false, encryptionAvailable: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toEqual([true]);
    expect((await controller.getSnapshot()).credentials).toEqual({ anthropic: true, openai: false, encryptionAvailable: true });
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
    await controller.clearApiKey('anthropic');
    answer({ anthropic: true, openai: false, encryptionAvailable: true });
    await Promise.resolve();
    await Promise.resolve();
    expect((await controller.getSnapshot()).credentials.anthropic).toBe(false);
  });
});

describe('VillageController: sharing context', () => {
  const PEOPLE = [
    { id: 'mia', name: 'Mia' },
    { id: 'bram', name: 'Bram' },
    { id: 'otto', name: 'Otto' },
    { id: 'ann', name: 'Ann' },
    { id: 'bea', name: 'Bea' },
  ];

  /** A village of five, started. */
  async function village(store = new InMemoryVillageStore()) {
    const parts = setup(store);
    await parts.controller.start(new FakePopulation(PEOPLE.map((p) => ({ ...p }))));
    return parts;
  }

  /** One finished turn: the user's prompt, then the agent's answer. */
  async function talk(parts: Awaited<ReturnType<typeof village>>, id: string, prompt: string, answer: string): Promise<void> {
    await parts.controller.sendPrompt(id, prompt);
    parts.runtime.emit({ type: 'turn-started', villagerId: id });
    parts.runtime.emit({ type: 'message', villagerId: id, text: answer });
    parts.runtime.emit({ type: 'turn-finished', villagerId: id, result: { status: 'completed' } });
  }

  async function view(parts: Awaited<ReturnType<typeof village>>, id: string) {
    const found = (await parts.controller.getSnapshot()).villagers.find((v) => v.profile.id === id);
    if (!found) throw new Error(`no villager ${id}`);
    return found;
  }

  it('stores a briefing note as pending context and journals a quiet line on both villagers', async () => {
    const parts = await village();
    await talk(parts, 'mia', 'Plan the fence', 'Use oak posts, two metres apart.');
    expect(await parts.controller.shareContext('mia', 'bram')).toEqual({ ok: true });
    await parts.controller.stop();

    const bram = await view(parts, 'bram');
    expect(bram.contextFrom).toEqual(['Mia']);
    const [stored] = bram.profile.pendingContext ?? [];
    expect(stored).toMatchObject({ fromId: 'mia', fromName: 'Mia', title: 'Plan the fence' });
    expect(stored?.text).toContain('User: Plan the fence');
    expect(stored?.text).toContain('Mia: Use oak posts, two metres apart.');

    const line = 'Mia shared their context with Bram';
    expect((await view(parts, 'bram')).journal.at(-1)).toMatchObject({ role: 'system', text: line });
    expect((await view(parts, 'mia')).journal.at(-1)).toMatchObject({ role: 'system', text: line });
    expect((await parts.store.loadJournal('bram')).map((e) => e.text)).toEqual([line]);
    expect((await parts.store.loadJournal('mia')).at(-1)?.text).toBe(line);
    // Mia keeps nothing pending: she was the teller.
    expect((await view(parts, 'mia')).contextFrom).toBeUndefined();
  });

  it('sends the next prompt composed with the note before the user\'s text, then clears it', async () => {
    const parts = await village();
    await talk(parts, 'mia', 'Plan the fence', 'Use oak posts.');
    await parts.controller.shareContext('mia', 'bram');

    await parts.controller.sendPrompt('bram', '  What wood should I buy?  ');
    const sent = parts.runtime.prompts.at(-1)?.prompt ?? '';
    expect(sent.startsWith('Context shared by Mia (from their conversation "Plan the fence"):\nBriefing from Mia')).toBe(true);
    expect(sent).toContain('Mia: Use oak posts.');
    expect(sent.endsWith("\n\nThe user's message:\nWhat wood should I buy?")).toBe(true);

    const after = await view(parts, 'bram');
    expect(after.profile.pendingContext).toBeUndefined();
    expect('pendingContext' in after.profile).toBe(false);
    expect(after.contextFrom).toBeUndefined();

    // The turn after that carries nothing extra.
    parts.runtime.emit({ type: 'turn-started', villagerId: 'bram' });
    parts.runtime.emit({ type: 'turn-finished', villagerId: 'bram', result: { status: 'completed' } });
    await parts.controller.sendPrompt('bram', 'And the gate?');
    expect(parts.runtime.prompts.at(-1)?.prompt).toBe('And the gate?');
  });

  it('shows the user\'s text only in the journal, with one quiet line for the use of the context', async () => {
    const parts = await village();
    await talk(parts, 'mia', 'Plan the fence', 'Use oak posts.');
    await parts.controller.shareContext('mia', 'bram');
    await parts.controller.sendPrompt('bram', 'What wood should I buy?');
    await parts.controller.stop();

    for (const journal of [(await view(parts, 'bram')).journal, await parts.store.loadJournal('bram')]) {
      expect(journal.map((e) => [e.role, e.text])).toEqual([
        ['system', 'Mia shared their context with Bram'],
        ['user', 'What wood should I buy?'],
        ['system', 'Used the context Mia shared'],
      ]);
    }
    const everything = (await parts.store.loadJournal('bram')).map((e) => e.text).join('\n');
    expect(everything).not.toContain('Context shared by');
    expect(everything).not.toContain("The user's message");
    expect(everything).not.toContain('oak posts');
  });

  it('names every teller on the line for the use of two notes', async () => {
    const parts = await village();
    await talk(parts, 'mia', 'First', 'One.');
    await talk(parts, 'otto', 'Second', 'Two.');
    await parts.controller.shareContext('mia', 'bram');
    await parts.controller.shareContext('otto', 'bram');
    expect((await view(parts, 'bram')).contextFrom).toEqual(['Mia', 'Otto']);
    await parts.controller.sendPrompt('bram', 'Go');
    const sent = parts.runtime.prompts.at(-1)?.prompt ?? '';
    expect(sent.indexOf('Context shared by Mia')).toBeLessThan(sent.indexOf('Context shared by Otto'));
    expect((await view(parts, 'bram')).journal.at(-1)?.text).toBe('Used the context Mia and Otto shared');
  });

  it('refuses while the listener is mid-turn, whether working or waiting for approval, and changes nothing', async () => {
    const parts = await village();
    await talk(parts, 'mia', 'Plan the fence', 'Use oak posts.');
    parts.runtime.emit({ type: 'turn-started', villagerId: 'bram' });
    const refused = await parts.controller.shareContext('mia', 'bram');
    expect(refused).toMatchObject({ ok: false });
    expect(refused.ok ? '' : refused.reason).toBe('Bram is busy with a task. Share again when it has finished.');

    parts.runtime.emit({ type: 'permission-request', villagerId: 'bram', request: { id: 'p1', toolName: 'Bash', summary: 'Run: npm test', risk: 'risky' } });
    expect(await parts.controller.shareContext('mia', 'bram')).toMatchObject({ ok: false });

    const bram = await view(parts, 'bram');
    expect(bram.profile.pendingContext).toBeUndefined();
    expect(bram.journal).toEqual([]);
    expect((await view(parts, 'mia')).journal.some((e) => e.text.includes('shared their context'))).toBe(false);
  });

  it('refuses while the listener\'s prompt is still being handed to the agent, so no note is left unread', async () => {
    const parts = await village();
    await talk(parts, 'mia', 'Plan the fence', 'Use oak posts.');
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    parts.runtime.sendPrompt = async () => { await gate; };
    const sending = parts.controller.sendPrompt('bram', 'hello');
    expect(await parts.controller.shareContext('mia', 'bram')).toMatchObject({ ok: false });
    release();
    await sending;
    expect((await view(parts, 'bram')).profile.pendingContext).toBeUndefined();
  });

  it('still accepts the note while the listener is idle, asleep or has an unread answer', async () => {
    const store = new InMemoryVillageStore();
    await store.saveProfile({ id: 'sleepy', ...FIRST_VILLAGER, name: 'Sleepy', sessionId: 's1', workspaceDir: '/w', createdAt: '2026-01-01T00:00:00Z', lastActiveAt: '2026-01-01T00:00:00Z' });
    const parts = setup(store);
    await parts.controller.start(new FakePopulation([...PEOPLE.map((p) => ({ ...p })), { id: 'sleepy', name: 'Sleepy' }]));
    await talk(parts, 'mia', 'Plan the fence', 'Use oak posts.');
    await talk(parts, 'otto', 'Unread', 'Waiting.'); // otto now has an unread answer
    expect((await view(parts, 'sleepy')).activity).toBe('dormant');
    expect((await view(parts, 'otto')).activity).toBe('has-result');
    expect((await view(parts, 'bram')).activity).toBe('idle');
    for (const listener of ['sleepy', 'otto', 'bram']) {
      expect(await parts.controller.shareContext('mia', listener)).toEqual({ ok: true });
      expect((await view(parts, listener)).contextFrom).toEqual(['Mia']);
    }
    // Receiving does not wake or acknowledge anyone.
    expect((await view(parts, 'sleepy')).activity).toBe('dormant');
    expect((await view(parts, 'otto')).activity).toBe('has-result');
  });

  it('refuses a villager with no conversation, itself and strangers, with plain reasons', async () => {
    const parts = await village();
    const silent = await parts.controller.shareContext('bram', 'mia');
    expect(silent).toEqual({ ok: false, reason: 'Bram has no conversation yet, so there is nothing to share.' });
    // Lines the app wrote are not a conversation.
    await talk(parts, 'otto', 'Hello', 'Hi');
    await parts.controller.shareContext('otto', 'ann');
    expect(await parts.controller.shareContext('ann', 'mia')).toMatchObject({ ok: false });
    await talk(parts, 'mia', 'Hello', 'Hi');
    expect(await parts.controller.shareContext('mia', 'mia')).toEqual({ ok: false, reason: 'Mia cannot share context with itself.' });
    expect(await parts.controller.shareContext('mia', 'nobody')).toEqual({ ok: false, reason: 'There is no such villager.' });
    expect(await parts.controller.shareContext('nobody', 'mia')).toEqual({ ok: false, reason: 'There is no such villager.' });
    expect((await view(parts, 'mia')).contextFrom).toBeUndefined();
  });

  it('discarding clears the pending context, for good, and the next prompt goes out plain', async () => {
    const parts = await village();
    await talk(parts, 'mia', 'Plan the fence', 'Use oak posts.');
    await parts.controller.shareContext('mia', 'bram');
    await parts.controller.discardContext('bram');
    await parts.controller.stop();
    const bram = await view(parts, 'bram');
    expect(bram.contextFrom).toBeUndefined();
    expect(bram.profile.pendingContext).toBeUndefined();
    expect((await parts.store.loadProfiles()).find((p) => p.id === 'bram')?.pendingContext).toBeUndefined();
    await parts.controller.sendPrompt('bram', 'Hello');
    expect(parts.runtime.prompts.at(-1)?.prompt).toBe('Hello');
    expect((await view(parts, 'bram')).journal.map((e) => e.text)).toEqual(['Mia shared their context with Bram', 'Hello']);
    await expect(parts.controller.discardContext('nobody')).rejects.toThrow('Unknown villager');
  });

  it('keeps at most three notes, the newest, and lets a newer note from the same teller replace the older', async () => {
    const parts = await village();
    await talk(parts, 'mia', 'Mia one', 'Answer one.');
    await talk(parts, 'otto', 'Otto one', 'Answer two.');
    await talk(parts, 'ann', 'Ann one', 'Answer three.');
    await talk(parts, 'bea', 'Bea one', 'Answer four.');
    for (const teller of ['mia', 'otto', 'ann']) await parts.controller.shareContext(teller, 'bram');
    expect((await view(parts, 'bram')).contextFrom).toEqual(['Mia', 'Otto', 'Ann']);

    // A fourth teller pushes the oldest out.
    await parts.controller.shareContext('bea', 'bram');
    expect((await view(parts, 'bram')).contextFrom).toEqual(['Otto', 'Ann', 'Bea']);

    // Otto says more and tells again: his old note goes, the new one is the newest.
    await talk(parts, 'otto', 'Otto two', 'Answer five.');
    await parts.controller.shareContext('otto', 'bram');
    const bram = await view(parts, 'bram');
    expect(bram.contextFrom).toEqual(['Ann', 'Bea', 'Otto']);
    expect(bram.profile.pendingContext).toHaveLength(3);
    const ottoNote = bram.profile.pendingContext?.find((n) => n.fromId === 'otto');
    expect(ottoNote?.text).toContain('Otto two');
    expect(ottoNote?.text).toContain('Answer five.');
  });

  it('keeps the pending context across a save and a load', async () => {
    const store = new InMemoryVillageStore();
    const first = await village(store);
    await talk(first, 'mia', 'Plan the fence', 'Use oak posts.');
    await first.controller.shareContext('mia', 'bram');
    await first.controller.stop();

    const second = await village(store);
    const bram = await view(second, 'bram');
    expect(bram.contextFrom).toEqual(['Mia']);
    expect(bram.profile.pendingContext?.[0]).toMatchObject({ fromId: 'mia', title: 'Plan the fence' });
    await second.controller.sendPrompt('bram', 'Go on');
    expect(second.runtime.prompts.at(-1)?.prompt).toContain('Context shared by Mia');
  });

  it('keeps the notes when the prompt could not be started, so the next try still carries them', async () => {
    const parts = await village();
    await talk(parts, 'mia', 'Plan the fence', 'Use oak posts.');
    await parts.controller.shareContext('mia', 'bram');
    parts.runtime.rejectNext = new Error('no key');
    await parts.controller.sendPrompt('bram', 'first try');
    const failed = await view(parts, 'bram');
    expect(failed.contextFrom).toEqual(['Mia']);
    expect(failed.journal.map((e) => e.text)).not.toContain('Used the context Mia shared');
    parts.runtime.rejectNext = undefined;
    await parts.controller.sendPrompt('bram', 'second try');
    expect(parts.runtime.prompts.at(-1)?.prompt).toContain('Context shared by Mia');
    expect((await view(parts, 'bram')).journal.at(-1)?.text).toBe('Used the context Mia shared');
  });

  it('loads profiles saved before shared context existed, with no pending context', async () => {
    const store = new InMemoryVillageStore();
    await store.saveProfile({ id: 'old-pip', ...FIRST_VILLAGER, workspaceDir: '/w', createdAt: '2026-01-01T00:00:00Z', lastActiveAt: '2026-01-01T00:00:00Z' });
    const { controller } = setup(store);
    await controller.start(new FakePopulation([{ id: 'old-pip', name: 'Pip' }]));
    const pip = (await controller.getSnapshot()).villagers[0]!;
    expect('contextFrom' in pip).toBe(false);
    expect('pendingContext' in pip.profile).toBe(false);
  });
});
