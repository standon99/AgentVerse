import { mkdtemp, readFile, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { USER_MESSAGE_LABEL, type AgentEvent, type TrustLevel, type VillagerProfile } from '@agent-village/protocol';
import { AgentRuntime, defaultProtectedDirs } from './runtime.js';
import type { AgentProvider, AgentSession, OpenSessionParams } from './provider.js';
import { SimulatedAgentProvider } from './simulated/simulated-provider.js';
import { PathResolver } from './trust/path-resolver.js';
import { TrustPolicy } from './trust/trust-policy.js';

const instant = (): Promise<void> => Promise.resolve();

let dataDir: string;
let workspaceDir: string;

beforeEach(async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'agents-runtime-'));
  dataDir = path.join(root, 'data');
  workspaceDir = path.join(root, 'ws');
});

afterEach(async () => {
  await rm(path.dirname(dataDir), { recursive: true, force: true });
});

function makeRuntime(extraProviders: AgentProvider[] = []): AgentRuntime {
  const home = os.homedir();
  return new AgentRuntime({
    providers: [new SimulatedAgentProvider({ dataDir, delay: instant }), ...extraProviders],
    policy: new TrustPolicy(PathResolver.forCurrentPlatform(home)),
    protectedDirs: defaultProtectedDirs(dataDir, home),
  });
}

function profile(trust: TrustLevel, overrides: Partial<VillagerProfile> = {}): VillagerProfile {
  return {
    id: 'v1',
    name: 'Ada',
    providerId: 'simulated',
    model: 'none',
    trust,
    workspaceDir,
    createdAt: '2026-12-05T00:00:00.000Z',
    lastActiveAt: '2026-12-05T00:00:00.000Z',
    ...overrides,
  };
}

/** Records every event and lets a test wait for one without timers. */
class Recorder {
  readonly events: AgentEvent[] = [];
  private waiters: { match: (e: AgentEvent) => boolean; resolve: (e: AgentEvent) => void }[] = [];

  constructor(runtime: AgentRuntime) {
    runtime.onEvent((e) => {
      this.events.push(e);
      for (const w of [...this.waiters]) {
        if (w.match(e)) {
          this.waiters = this.waiters.filter((x) => x !== w);
          w.resolve(e);
        }
      }
    });
  }

  next<T extends AgentEvent['type']>(type: T, from = 0): Promise<Extract<AgentEvent, { type: T }>> {
    const seen = this.events.slice(from).find((e) => e.type === type);
    if (seen !== undefined) return Promise.resolve(seen as Extract<AgentEvent, { type: T }>);
    return new Promise((resolve) => {
      this.waiters.push({ match: (e) => e.type === type, resolve: (e) => resolve(e as Extract<AgentEvent, { type: T }>) });
    });
  }

  of<T extends AgentEvent['type']>(type: T): Extract<AgentEvent, { type: T }>[] {
    return this.events.filter((e): e is Extract<AgentEvent, { type: T }> => e.type === type);
  }

  types(): string[] {
    return this.events.map((e) => e.type);
  }
}

describe('AgentRuntime with the simulated provider', () => {
  it('runs a full turn in order', async () => {
    const runtime = makeRuntime();
    const rec = new Recorder(runtime);
    await runtime.sendPrompt(profile('ask-risky'), 'hello there');
    const finished = await rec.next('turn-finished');

    const types = rec.types();
    expect(types[0]).toBe('turn-started');
    expect(types[1]).toBe('session');
    expect(types[2]).toBe('status');
    expect(types.at(-2)).toBe('message');
    expect(types.at(-1)).toBe('turn-finished');
    expect(types.filter((t) => t === 'text-delta').length).toBeGreaterThan(1);

    const deltas = rec.of('text-delta').map((e) => e.text).join('');
    const message = rec.of('message')[0];
    expect(message?.text).toBe(deltas);
    expect(message?.text).toContain('first exchange');
    expect(rec.of('status')[0]?.kind).toBe('thinking');
    expect(finished.result).toMatchObject({ status: 'completed', costUsd: 0 });
    expect(finished.result.inputTokens).toBeGreaterThan(0);
    expect(finished.result.outputTokens).toBeGreaterThan(0);
    expect(runtime.isBusy('v1')).toBe(false);
    await runtime.dispose();
  });

  it('answers only the user\'s own text when shared context rides in front of it', async () => {
    const runtime = makeRuntime();
    const rec = new Recorder(runtime);
    // The note mentions deleting; that must not make the simulation ask to delete something.
    const composed = `Context shared by Mia (from their conversation "Clean up"):\nUser: delete the build folder\nMia: Done.\n\n${USER_MESSAGE_LABEL}\nhello there`;
    await runtime.sendPrompt(profile('ask-always'), composed);
    await rec.next('turn-finished');
    expect(rec.of('permission-request')).toHaveLength(0);
    const reply = rec.of('message')[0]?.text ?? '';
    expect(reply).toContain('You said "hello there"');
    expect(reply).not.toContain('Context shared');
    await runtime.dispose();
  });

  it('starts two subagents a second apart and finishes them before the reply when asked to delegate', async () => {
    const waits: number[] = [];
    const home = os.homedir();
    const runtime = new AgentRuntime({
      providers: [new SimulatedAgentProvider({ dataDir, delay: async (ms) => void waits.push(ms) })],
      policy: new TrustPolicy(PathResolver.forCurrentPlatform(home)),
      protectedDirs: defaultProtectedDirs(dataDir, home),
    });
    const rec = new Recorder(runtime);
    await runtime.sendPrompt(profile('ask-risky'), 'Please delegate this survey');
    const finished = await rec.next('turn-finished');
    expect(finished.result.status).toBe('completed');

    const helpers = rec.events.filter((e) => e.type.startsWith('subagent-'));
    const [first, second] = rec.of('subagent-started');
    expect(first).toMatchObject({ title: 'Survey the workspace', subagentType: 'Explore' });
    expect(second).toMatchObject({ title: 'Check the tests', subagentType: 'general-purpose' });
    const id = (e: (typeof helpers)[number]): string => ('subagentId' in e ? e.subagentId : '');
    expect(helpers.map((e) => [e.type, id(e) === first?.subagentId ? 1 : 2, 'text' in e ? e.text : ''])).toEqual([
      ['subagent-started', 1, ''],
      ['subagent-activity', 1, 'Looking for **/*.md'],
      ['subagent-started', 2, ''],
      ['subagent-activity', 2, 'Reading package.json'],
      ['subagent-activity', 1, 'Reading notes.md'],
      ['subagent-activity', 2, 'Running: npm test'],
      ['subagent-activity', 1, 'Searching for TODO'],
      ['subagent-activity', 2, 'Reading test-report.txt'],
      ['subagent-finished', 1, ''],
      ['subagent-finished', 2, ''],
    ]);
    // A second between the two starts, as the delay saw it.
    expect(waits.slice(1, 2)).toEqual([1000]);
    const types = rec.types();
    expect(types.lastIndexOf('subagent-finished')).toBeLessThan(types.indexOf('text-delta'));
    expect(types.at(-1)).toBe('turn-finished');
    await runtime.dispose();
  });

  it('finishes open subagents when a delegating turn is interrupted', async () => {
    let release: (() => void) | undefined;
    const home = os.homedir();
    const runtime = new AgentRuntime({
      providers: [new SimulatedAgentProvider({ dataDir, delay: (ms) => (ms === 1000 ? new Promise((resolve) => (release = resolve)) : Promise.resolve()) })],
      policy: new TrustPolicy(PathResolver.forCurrentPlatform(home)),
      protectedDirs: defaultProtectedDirs(dataDir, home),
    });
    const rec = new Recorder(runtime);
    await runtime.sendPrompt(profile('ask-risky'), 'spin up a subagent');
    await rec.next('subagent-activity');
    await runtime.interrupt('v1');
    release?.();
    const finished = await rec.next('turn-finished');
    expect(finished.result.status).toBe('interrupted');
    expect(rec.of('subagent-started')).toHaveLength(1);
    expect(rec.of('subagent-finished').map((e) => e.subagentId)).toEqual([rec.of('subagent-started')[0]?.subagentId]);
    await runtime.dispose();
  });

  it('routes a write through the trust policy: automatic under ask-risky', async () => {
    const runtime = makeRuntime();
    const rec = new Recorder(runtime);
    await runtime.sendPrompt(profile('ask-risky'), 'please write some notes');
    await rec.next('turn-finished');

    expect(rec.of('permission-request')).toHaveLength(0);
    expect(rec.of('permission-resolved')).toHaveLength(0);
    expect(rec.of('status').map((s) => s.text)).toContain('Writing notes.md');
    expect(rec.of('message')[0]?.text).toContain('wrote notes.md');
    await runtime.dispose();
  });

  it.each([
    ['ask-always', 'please write some notes', 'Write notes.md', 'safe'],
    ['ask-risky', 'delete the old stuff', 'Run: rm -rf build', 'risky'],
    ['ask-risky', 'install prettier', 'Run: npm install --save-dev prettier', 'risky'],
  ] as const)('asks under %s for "%s" and proceeds when allowed', async (trust, prompt, summary, risk) => {
    const runtime = makeRuntime();
    const rec = new Recorder(runtime);
    await runtime.sendPrompt(profile(trust), prompt);
    const ask = await rec.next('permission-request');
    expect(ask.request).toMatchObject({ summary, risk });
    expect(runtime.isBusy('v1')).toBe(true);

    runtime.resolvePermission('v1', ask.request.id, { behavior: 'allow' });
    const finished = await rec.next('turn-finished');
    expect(finished.result.status).toBe('completed');
    expect(rec.of('permission-resolved')).toEqual([
      { type: 'permission-resolved', villagerId: 'v1', requestId: ask.request.id, decision: { behavior: 'allow' }, automatic: false },
    ]);
    expect(rec.of('message')[0]?.text).not.toContain('refused');
    await runtime.dispose();
  });

  it('reports a refusal when the user denies', async () => {
    const runtime = makeRuntime();
    const rec = new Recorder(runtime);
    await runtime.sendPrompt(profile('ask-risky'), 'delete everything');
    const ask = await rec.next('permission-request');
    runtime.resolvePermission('v1', ask.request.id, { behavior: 'deny', message: 'not today' });
    await rec.next('turn-finished');
    expect(rec.of('message')[0]?.text).toMatch(/refused \(not today\)/);
    expect(rec.of('permission-resolved')[0]?.automatic).toBe(false);
    await runtime.dispose();
  });

  it('lets free rein run a risky command inside the workspace without asking', async () => {
    const runtime = makeRuntime();
    const rec = new Recorder(runtime);
    await runtime.sendPrompt(profile('free-rein'), 'delete the build folder');
    await rec.next('turn-finished');
    expect(rec.of('permission-request')).toHaveLength(0);
    expect(rec.of('message')[0]?.text).toContain('deleted the build folder');
    await runtime.dispose();
  });

  it('denies automatically when the workspace itself is protected', async () => {
    const runtime = makeRuntime();
    const rec = new Recorder(runtime);
    // A villager whose workspace is inside the runtime's data directory may not touch anything.
    await runtime.sendPrompt(profile('free-rein', { workspaceDir: path.join(dataDir, 'inner') }), 'write a note');
    await rec.next('turn-finished');
    expect(rec.of('permission-request')).toHaveLength(0);
    const resolved = rec.of('permission-resolved');
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({ automatic: true, decision: { behavior: 'deny' } });
    expect(rec.of('message')[0]?.text).toContain('refused');
    await runtime.dispose();
  });

  it('applies a trust change on the next turn without reopening', async () => {
    const runtime = makeRuntime();
    const rec = new Recorder(runtime);
    await runtime.sendPrompt(profile('ask-always'), 'write notes');
    const ask = await rec.next('permission-request');
    runtime.resolvePermission('v1', ask.request.id, { behavior: 'allow' });
    await rec.next('turn-finished');

    const mark = rec.events.length;
    await runtime.sendPrompt(profile('ask-risky'), 'write more notes');
    await rec.next('turn-finished', mark);
    expect(rec.events.slice(mark).filter((e) => e.type === 'permission-request')).toHaveLength(0);
    // Same session: no second `session` event.
    expect(rec.of('session')).toHaveLength(1);
    await runtime.dispose();
  });

  it('rejects a second prompt while a turn is running', async () => {
    const runtime = makeRuntime();
    const rec = new Recorder(runtime);
    await runtime.sendPrompt(profile('ask-always'), 'write notes');
    await rec.next('permission-request');
    await expect(runtime.sendPrompt(profile('ask-always'), 'again')).rejects.toThrow(/already working/);
    await runtime.dispose();
  });

  it('rejects a second prompt sent before the first one was even accepted', async () => {
    const runtime = makeRuntime();
    const rec = new Recorder(runtime);
    const first = runtime.sendPrompt(profile('ask-risky'), 'hello');
    const second = expect(runtime.sendPrompt(profile('ask-risky'), 'hello again')).rejects.toThrow(/already working/);
    await expect(first).resolves.toBeUndefined();
    await second;
    await rec.next('turn-finished');
    await runtime.dispose();
  });

  it('accepts a new prompt from inside a turn-finished listener', async () => {
    const runtime = makeRuntime();
    const rec = new Recorder(runtime);
    let followUp: Promise<void> | undefined;
    runtime.onEvent((e) => {
      if (e.type === 'turn-finished' && followUp === undefined) followUp = runtime.sendPrompt(profile('ask-risky'), 'and then?');
    });
    await runtime.sendPrompt(profile('ask-risky'), 'first');
    await rec.next('turn-finished');
    await expect(followUp).resolves.toBeUndefined();
    await runtime.dispose();
  });

  it('interrupts a turn that waits for approval', async () => {
    const runtime = makeRuntime();
    const rec = new Recorder(runtime);
    await runtime.sendPrompt(profile('ask-always'), 'write notes');
    const ask = await rec.next('permission-request');
    await runtime.interrupt('v1');
    const finished = await rec.next('turn-finished');
    expect(finished.result.status).toBe('interrupted');
    expect(rec.of('permission-resolved')[0]).toMatchObject({ requestId: ask.request.id, automatic: true });
    expect(runtime.isBusy('v1')).toBe(false);
    // Late answers to a cancelled request are ignored.
    expect(() => runtime.resolvePermission('v1', ask.request.id, { behavior: 'allow' })).not.toThrow();
    await runtime.dispose();
  });

  it('survives a throwing listener', async () => {
    const runtime = makeRuntime();
    runtime.onEvent(() => {
      throw new Error('listener bug');
    });
    const rec = new Recorder(runtime);
    await runtime.sendPrompt(profile('ask-risky'), 'hello');
    const finished = await rec.next('turn-finished');
    expect(finished.result.status).toBe('completed');
    await runtime.dispose();
  });

  it('remembers across a restart by resuming the same session id', async () => {
    const first = makeRuntime();
    const rec1 = new Recorder(first);
    await first.sendPrompt(profile('ask-risky'), 'my name is Ada');
    await rec1.next('turn-finished');
    const sessionId = (await rec1.next('session')).sessionId;
    const mark = rec1.events.length;
    await first.sendPrompt(profile('ask-risky'), 'what is the weather');
    await rec1.next('turn-finished', mark);
    await first.dispose();

    const saved = JSON.parse(await readFile(path.join(dataDir, 'simulated', `${sessionId}.json`), 'utf8')) as { exchanges: unknown[] };
    expect(saved.exchanges).toHaveLength(2);

    const second = makeRuntime();
    const rec2 = new Recorder(second);
    await second.sendPrompt(profile('ask-risky', { sessionId }), 'do you remember me?');
    await rec2.next('turn-finished');
    expect((await rec2.next('session')).sessionId).toBe(sessionId);
    const reply = rec2.of('message')[0]?.text ?? '';
    expect(reply).toContain('exchange number 3');
    expect(reply).toContain('what is the weather');
    await second.dispose();
  });

  it('starts a fresh simulated session when given a foreign session id', async () => {
    const runtime = makeRuntime();
    const rec = new Recorder(runtime);
    await runtime.sendPrompt(profile('ask-risky', { sessionId: '5b3f2c1a-8d4e-4f6b-9a7c-2e1d0f9b8a6c' }), 'hi');
    await rec.next('turn-finished');
    expect((await rec.next('session')).sessionId).toMatch(/^sim-/);
    expect(rec.of('message')[0]?.text).toContain('first exchange');
    await runtime.dispose();
  });

  it('sleep closes the session and the next prompt reopens it', async () => {
    const runtime = makeRuntime();
    const rec = new Recorder(runtime);
    await runtime.sendPrompt(profile('ask-risky'), 'one');
    await rec.next('turn-finished');
    await runtime.sleep('v1');
    const mark = rec.events.length;
    await runtime.sendPrompt(profile('ask-risky'), 'two');
    await rec.next('turn-finished', mark);
    // Resumed from the id the runtime saw, even though the host never saved it in the profile.
    expect(rec.of('message')[1]?.text).toContain('exchange number 2');
    await runtime.dispose();
  });

  it('refuses work after dispose', async () => {
    const runtime = makeRuntime();
    await runtime.dispose();
    await expect(runtime.sendPrompt(profile('ask-risky'), 'hi')).rejects.toThrow(/disposed/);
  });
});

describe('AgentRuntime provider selection', () => {
  class StubProvider implements AgentProvider {
    readonly id = 'claude' as const;
    opened: OpenSessionParams[] = [];
    closed = 0;
    async openSession(params: OpenSessionParams): Promise<AgentSession> {
      this.opened.push(params);
      return {
        runTurn: async () => {
          params.emit({ type: 'turn-started', villagerId: params.profile.id });
          params.emit({ type: 'turn-finished', villagerId: params.profile.id, result: { status: 'completed' } });
        },
        resolvePermission: () => false,
        interrupt: async () => undefined,
        close: async () => {
          this.closed++;
        },
      };
    }
  }

  it('uses the provider named by the profile and reopens when it changes', async () => {
    const stub = new StubProvider();
    const runtime = makeRuntime([stub]);
    const rec = new Recorder(runtime);
    await runtime.sendPrompt(profile('ask-risky', { providerId: 'claude', model: 'claude-opus-5-5' }), 'hi');
    await rec.next('turn-finished');
    expect(stub.opened).toHaveLength(1);
    expect(stub.opened[0]?.profile.model).toBe('claude-opus-5-5');

    const mark = rec.events.length;
    await runtime.sendPrompt(profile('ask-risky'), 'hi');
    await rec.next('turn-finished', mark);
    expect(stub.closed).toBe(1);
    expect(rec.events.slice(mark).some((e) => e.type === 'message')).toBe(true);
    await runtime.dispose();
  });

  it('rejects an unknown provider', async () => {
    const runtime = makeRuntime();
    await expect(runtime.sendPrompt(profile('ask-risky', { providerId: 'claude' }), 'hi')).rejects.toThrow(/No agent provider/);
    expect(runtime.isBusy('v1')).toBe(false);
    await runtime.dispose();
  });
});
