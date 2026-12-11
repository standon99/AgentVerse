import { describe, expect, it } from 'vitest';
import type { AgentEventListener, AgentRuntimeApi, CredentialStatus, VillagerProfile } from '@agentverse/protocol';
import { DirectorService } from '../director/director-service.js';
import { PreviewBrainFactory } from '../director/brains.js';
import { composePrompt } from '../pending-context.js';
import { InMemoryDocumentStore, type Scheduler } from '../ports.js';
import { VillageController } from '../village-controller.js';
import { VillageCore } from '../village-core.js';
import { InMemoryVillageStore } from '../village-store.js';
import { WorldService } from '../world/world-service.js';
import { ChatImportService, type ClaudeCodeSessions, type ExportFiles, type FoundSession, type PickedExport } from './chat-import-service.js';
import type { ImportedMessage } from './imported-conversation.js';

const SESSION = '6f1c2a10-3b7e-4c55-9d2e-1a8f0b9c4d21';
const GONE = 'c3e85f02-6d19-4a7b-8e40-9f1b2d6c7a35';
const stillTime: Scheduler = { schedule: () => () => {} };

function conversation(count: number): ImportedMessage[] {
  return Array.from({ length: count }, (_, i) => ({
    role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
    text: i % 2 === 0 ? `Question ${i}` : `Answer ${i}`,
    at: new Date(Date.UTC(2026, 4, 1, 0, i)).toISOString(),
  }));
}

function found(sessionId: string, refusal?: string): FoundSession {
  return {
    sessionId,
    projectName: 'garden',
    projectPath: '/home/you/garden',
    cwd: '/home/you/garden',
    title: 'Plant tomatoes',
    lastActiveAt: '2026-05-01T00:00:00.000Z',
    messageCount: 320,
    partial: false,
    ...(refusal !== undefined ? { ownFolderRefusal: refusal } : {}),
  };
}

class FakeSessions implements ClaudeCodeSessions {
  readonly resumed: string[] = [];
  readonly sessions = [found(SESSION), found(GONE, 'The folder /home/you/old no longer exists, so the session cannot continue there.')];
  async list() {
    return { ok: true as const, sessions: this.sessions, total: this.sessions.length, folder: '/home/you/.claude' };
  }
  async read(sessionId: string) {
    const session = this.sessions.find((s) => s.sessionId === sessionId);
    return session ? { ok: true as const, session, messages: conversation(320) } : { ok: false as const, reason: 'not listed' };
  }
  async prepareResume(sessionId: string) {
    this.resumed.push(sessionId);
  }
}

class FakeExports implements ExportFiles {
  cancelled = false;
  beforePick: Promise<void> | undefined;
  reads = 0;

  async pick(): Promise<PickedExport> {
    await this.beforePick;
    if (this.cancelled) return { ok: false, cancelled: true };
    return {
      ok: true,
      fileName: 'conversations.json',
      reread: async () => {
        this.reads++;
        const picked = await this.pick();
        if (!picked.ok) throw new Error('Expected an export');
        return { ok: true, conversations: picked.conversations };
      },
      conversations: [
        { id: 'old', title: 'Older chat', lastActiveAt: '2026-01-01T00:00:00.000Z', messages: conversation(2) },
        { id: 'new', title: 'Sourdough', lastActiveAt: '2026-03-01T00:00:00.000Z', messages: conversation(4) },
        { id: 'empty', title: 'Nothing', lastActiveAt: '2026-04-01T00:00:00.000Z', messages: [] },
      ],
    };
  }
}

function setup(store = new InMemoryVillageStore()) {
  const listeners = new Set<AgentEventListener>();
  const prompts: { profile: VillagerProfile; prompt: string }[] = [];
  const runtime: AgentRuntimeApi = {
    sendPrompt: async (profile, prompt) => void prompts.push({ profile, prompt }),
    resolvePermission: () => {},
    interrupt: async () => {},
    sleep: async () => {},
    isBusy: () => false,
    onEvent: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose: async () => {},
  };
  const credentials = {
    status: async (): Promise<CredentialStatus> => ({ anthropic: false, openai: false, encryptionAvailable: true }),
    save: async (): Promise<CredentialStatus> => ({ anthropic: true, openai: false, encryptionAvailable: true }),
    clear: async (): Promise<CredentialStatus> => ({ anthropic: false, openai: false, encryptionAvailable: true }),
  };
  let n = 0;
  const controller = new VillageController({
    store,
    runtime,
    credentials,
    workspaces: { provision: async (id) => `/village/${id}/workspace` },
    clock: { now: () => new Date('2026-12-06T10:00:00Z') },
    newId: () => `id${++n}`,
    reportError: () => {},
  });
  const world = new WorldService({ store: new InMemoryDocumentStore(), scheduler: stillTime, now: () => 0, newSeed: () => 7, reportError: () => {}, log: () => {}, options: { population: 2 } });
  const director = new DirectorService({ store: new InMemoryDocumentStore(), brains: new PreviewBrainFactory(), now: () => 0, scheduler: stillTime, reportError: () => {} });
  const sessions = new FakeSessions();
  const exports = new FakeExports();
  const village = new VillageCore({ controller, world, director, imports: { claudeCode: sessions, exports } });
  const villager = async (id: string) => (await village.getSnapshot()).villagers.find((v) => v.profile.id === id);
  return { village, world, store, sessions, prompts, villager, controller, exports };
}

describe('importing a Claude Code session to continue in its own folder', () => {
  it('makes a claude villager in the session’s folder that resumes the session, asking before everything', async () => {
    const { village, world, store, sessions, villager } = setup();
    await village.start();
    const reply = await village.importChat({ source: 'claude-code', sessionId: SESSION, workspace: 'session-folder' });
    expect(reply).toMatchObject({ ok: true, summary: expect.stringContaining('continues "Plant tomatoes"') });
    if (!reply.ok) return;
    const view = await villager(reply.villagerId);
    expect(view?.profile).toMatchObject({
      providerId: 'claude',
      workspaceDir: '/home/you/garden',
      sessionId: SESSION,
      trust: 'ask-always',
      chatTitle: { text: 'Plant tomatoes', source: 'automatic' },
      importedFrom: { source: 'claude-code', id: SESSION },
    });
    expect(view?.profile.pendingContext).toBeUndefined();
    expect(view?.activity).toBe('dormant');
    expect(sessions.resumed).toEqual([SESSION]);
    // The same path as "New villager": a name, a place in the world.
    expect(world.inhabitants().map((i) => i.id)).toContain(reply.villagerId);
    // The most recent 300 messages, in order and with their times, then where it came from.
    const journal = view?.journal ?? [];
    expect(journal.filter((e) => e.role !== 'system')).toHaveLength(300);
    expect(journal[0]).toMatchObject({ role: 'user', text: 'Question 20', at: '2026-05-01T00:20:00.000Z' });
    expect(journal.at(-1)).toMatchObject({ role: 'system', text: expect.stringContaining('continues that session') });
    await village.stop();
    expect(await store.loadJournal(reply.villagerId)).toHaveLength(301);
    expect((await store.loadProfiles()).find((p) => p.id === reply.villagerId)?.sessionId).toBe(SESSION);
  });

  it('refuses the session’s own folder when it no longer exists, and makes nobody', async () => {
    const { village, sessions } = setup();
    await village.start();
    const before = (await village.getSnapshot()).villagers.length;
    const reply = await village.importChat({ source: 'claude-code', sessionId: GONE, workspace: 'session-folder' });
    expect(reply).toEqual({ ok: false, reason: expect.stringContaining('no longer exists') });
    expect((await village.getSnapshot()).villagers).toHaveLength(before);
    expect(sessions.resumed).toEqual([]);
  });
});

describe('importing a Claude Code session into its own village workspace', () => {
  it('starts afresh in the village workspace with the recent exchanges as pending context for the first prompt', async () => {
    const { village, prompts, villager } = setup();
    await village.start();
    const reply = await village.importChat({ source: 'claude-code', sessionId: GONE, workspace: 'village' });
    if (!reply.ok) throw new Error(reply.reason);
    const view = await villager(reply.villagerId);
    expect(view?.profile).toMatchObject({ providerId: 'claude', workspaceDir: `/village/${reply.villagerId}/workspace`, trust: 'ask-risky' });
    expect(view?.profile.sessionId).toBeUndefined();
    expect(view?.contextFrom).toEqual(['Claude Code']);
    const note = view?.profile.pendingContext?.[0];
    expect(note?.text).toContain('Answer 319');
    expect(note?.title).toBe('Plant tomatoes');
    await village.sendPrompt(reply.villagerId, 'Carry on');
    expect(prompts.at(-1)?.prompt).toBe(composePrompt([note!], 'Carry on'));
  });
});

describe('importing a claude.ai conversation', () => {
  it('lists the export newest first without empty conversations, then imports one with its journal and pending context', async () => {
    const { village, villager } = setup();
    await village.start();
    const listing = await village.pickClaudeExport();
    expect(listing).toMatchObject({ ok: true, fileName: 'conversations.json', emptySkipped: 1 });
    if (!listing.ok) return;
    expect(listing.conversations.map((c) => [c.conversationId, c.messageCount, c.alreadyHere])).toEqual([['new', 4, false], ['old', 2, false]]);
    const reply = await village.importChat({ source: 'claude-ai', conversationId: 'new' });
    if (!reply.ok) throw new Error(reply.reason);
    const view = await villager(reply.villagerId);
    expect(view?.profile).toMatchObject({ providerId: 'claude', chatTitle: { text: 'Sourdough', source: 'automatic' }, importedFrom: { source: 'claude-ai', id: 'new' } });
    expect(view?.profile.sessionId).toBeUndefined();
    expect(view?.journal.filter((e) => e.role !== 'system').map((e) => e.text)).toEqual(['Question 0', 'Answer 1', 'Question 2', 'Answer 3']);
    expect(view?.profile.pendingContext?.[0]).toMatchObject({ fromName: 'claude.ai', title: 'Sourdough' });
    const again = await village.pickClaudeExport();
    expect(again.ok && again.conversations.map((c) => [c.conversationId, c.alreadyHere])).toEqual([['new', true], ['old', false]]);
    expect(await village.importChat({ source: 'claude-ai', conversationId: 'new' })).toEqual({ ok: false, reason: 'This conversation already lives in the village.' });
  });

  it('rereads each conversation without another pick and releases the selection on close', async () => {
    const { village, exports } = setup();
    await village.start();
    await village.pickClaudeExport();
    expect(exports.reads).toBe(0);
    expect(await village.importChat({ source: 'claude-ai', conversationId: 'new' })).toMatchObject({ ok: true });
    expect(await village.importChat({ source: 'claude-ai', conversationId: 'old' })).toMatchObject({ ok: true });
    expect(exports.reads).toBe(2);
    await village.clearClaudeExport();
    expect(await village.importChat({ source: 'claude-ai', conversationId: 'old' })).toMatchObject({ ok: false, reason: expect.stringContaining('Choose the export file again') });
  });

  it('discards the previous selection when choosing another export is cancelled', async () => {
    const { village, exports } = setup();
    await village.start();
    await village.pickClaudeExport();
    exports.cancelled = true;
    expect(await village.pickClaudeExport()).toEqual({ ok: false, cancelled: true });
    expect(await village.importChat({ source: 'claude-ai', conversationId: 'old' })).toMatchObject({ ok: false });
    expect(exports.reads).toBe(0);
  });

  it('keeps the export cleared if a file dialog returns after the view closes', async () => {
    const { village, exports } = setup();
    await village.start();
    let commitPick: (() => void) | undefined;
    exports.beforePick = new Promise<void>((resolve) => {
      commitPick = resolve;
    });
    const picking = village.pickClaudeExport();
    await village.clearClaudeExport();
    commitPick?.();
    expect(await picking).toEqual({ ok: false, cancelled: true });
    expect(await village.importChat({ source: 'claude-ai', conversationId: 'old' })).toMatchObject({ ok: false });
    expect(exports.reads).toBe(0);
  });

  it('refuses an id that is not in the chosen export', async () => {
    const { village } = setup();
    await village.start();
    expect(await village.importChat({ source: 'claude-ai', conversationId: 'new' })).toMatchObject({ ok: false, reason: expect.stringContaining('Choose the export file again') });
    await village.pickClaudeExport();
    expect(await village.importChat({ source: 'claude-ai', conversationId: 'empty' })).toMatchObject({ ok: false });
  });
});

describe('the "Already here" rule', () => {
  it('marks and refuses a session a living villager holds, imported either way', async () => {
    const { village } = setup();
    await village.start();
    await village.importChat({ source: 'claude-code', sessionId: GONE, workspace: 'village' });
    const listing = await village.listClaudeCodeSessions();
    expect(listing.ok && listing.sessions.map((s) => [s.sessionId, s.alreadyHere])).toEqual([[SESSION, false], [GONE, true]]);
    expect(await village.importChat({ source: 'claude-code', sessionId: GONE, workspace: 'village' })).toEqual({ ok: false, reason: 'This session already lives in the village.' });
  });

  it('counts archived villagers too, including ones saved with just the session id', async () => {
    const store = new InMemoryVillageStore();
    const { village } = setup(store);
    await village.start();
    const reply = await village.importChat({ source: 'claude-code', sessionId: SESSION, workspace: 'session-folder' });
    if (!reply.ok) throw new Error(reply.reason);
    expect(await village.removeVillager(reply.villagerId)).toMatchObject({ ok: true });
    expect((await village.getSnapshot()).villagers.some((v) => v.profile.sessionId === SESSION)).toBe(false);
    const listing = await village.listClaudeCodeSessions();
    expect(listing.ok && listing.sessions.find((s) => s.sessionId === SESSION)?.alreadyHere).toBe(true);
    expect(await village.importChat({ source: 'claude-code', sessionId: SESSION, workspace: 'village' })).toMatchObject({ ok: false });
  });

  it('recognises a session held by a villager saved before imports existed', async () => {
    const store = new InMemoryVillageStore();
    await store.saveProfile({ id: 'pip', name: 'Pip', providerId: 'claude', model: 'm', trust: 'ask-risky', workspaceDir: '/w', sessionId: SESSION, createdAt: '2026-01-01T00:00:00Z', lastActiveAt: '2026-01-01T00:00:00Z' });
    const { village } = setup(store);
    await village.start();
    const listing = await village.listClaudeCodeSessions();
    expect(listing.ok && listing.sessions.find((s) => s.sessionId === SESSION)?.alreadyHere).toBe(true);
  });
});

describe('importing respects the register', () => {
  it('refuses once the village is full, as "New villager" does', async () => {
    const { village } = setup();
    await village.start();
    while ((await village.addVillager()).ok);
    const reply = await village.importChat({ source: 'claude-code', sessionId: GONE, workspace: 'village' });
    expect(reply).toEqual({ ok: false, reason: 'The village is full: at most 24 villagers live here.' });
  });

  it('says plainly when there is nothing to import from', async () => {
    const { controller } = setup();
    const bare = new ChatImportService({ controller, addVillager: async () => ({ ok: false, reason: 'unused' }), claudeCode: undefined, exports: undefined, provider: 'claude' });
    expect(await bare.listClaudeCodeSessions()).toMatchObject({ ok: false, reason: expect.stringContaining('cannot be imported here') });
    expect(await bare.pickClaudeExport()).toMatchObject({ ok: false, reason: expect.stringContaining('cannot be imported here') });
    expect(await bare.importChat({ source: 'claude-code', sessionId: SESSION, workspace: 'village' })).toMatchObject({ ok: false });
  });
});
