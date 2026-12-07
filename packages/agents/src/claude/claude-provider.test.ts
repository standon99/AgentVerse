import * as os from 'node:os';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { HookCallback, Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentEvent, TrustLevel, VillagerProfile } from '@agent-village/protocol';
import { AgentRuntime, defaultProtectedDirs } from '../runtime.js';
import { PathResolver } from '../trust/path-resolver.js';
import { TrustPolicy } from '../trust/trust-policy.js';
import { AsyncQueue } from './async-queue.js';
import { ClaudeAgentProvider, SESSION_RETENTION_DAYS, type QueryFunction, type QueryHandle } from './claude-provider.js';

const DUMMY_KEY = 'sk-ant-invalid-smoke-test';
const SESSION = '5b3f2c1a-8d4e-4f6b-9a7c-2e1d0f9b8a6c';
const dataDir = path.join(os.tmpdir(), 'agents-claude-test-data');
const workspaceDir = path.join(os.tmpdir(), 'agents-claude-test-ws');

// ---- Scripted SDK messages. The SDK types are large; tests build only the fields we read. ----
const sdk = (m: Record<string, unknown>): SDKMessage => ({ session_id: SESSION, uuid: 'u', ...m }) as unknown as SDKMessage;
const init = (): SDKMessage => sdk({ type: 'system', subtype: 'init', apiKeySource: 'ANTHROPIC_API_KEY' });
const delta = (text: string): SDKMessage =>
  sdk({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
const assistant = (content: unknown[], extra: Record<string, unknown> = {}): SDKMessage =>
  sdk({ type: 'assistant', parent_tool_use_id: null, message: { content }, ...extra });
const fromSubagent = (parent: string, content: unknown[]): SDKMessage =>
  sdk({ type: 'assistant', parent_tool_use_id: parent, message: { content } });
const toolResult = (toolUseId: string, parent: string | null = null, extra: Record<string, unknown> = {}): SDKMessage =>
  sdk({ type: 'user', parent_tool_use_id: parent, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'report' }] }, ...extra });
const startHelper = (id: string, description: string, subagentType?: string): SDKMessage =>
  assistant([{ type: 'tool_use', id, name: 'Agent', input: { description, prompt: 'Do the thing in detail.', ...(subagentType ? { subagent_type: subagentType } : {}) } }]);
const result = (totalCost: number, extra: Record<string, unknown> = {}): SDKMessage =>
  sdk({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'done',
    total_cost_usd: totalCost,
    usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 2, cache_read_input_tokens: 3 },
    errors: [],
    ...extra,
  });

type Script = (prompt: string, q: FakeQuery) => Promise<void> | void;

/** Stands in for the SDK's Query: records options and plays a script per prompt. */
class FakeQuery implements QueryHandle {
  readonly inputs: string[] = [];
  closed = false;
  interrupts = 0;
  onInterrupt: (() => void) | undefined;
  private readonly out = new AsyncQueue<SDKMessage>();

  constructor(
    readonly options: Options,
    prompt: AsyncIterable<SDKUserMessage>,
    script: Script,
  ) {
    void (async () => {
      for await (const m of prompt) {
        const content = m.message.content;
        const text = typeof content === 'string' ? content : '';
        this.inputs.push(text);
        await script(text, this);
      }
    })();
  }

  emit(...messages: SDKMessage[]): void {
    for (const m of messages) if (!this.out.isEnded) this.out.push(m);
  }

  /** The process dies: the stream ends with no result. */
  die(): void {
    this.out.end();
  }

  /** Calls our PreToolUse hook and, when it says "ask", our canUseTool, like the SDK does. */
  async useTool(toolName: string, input: Record<string, unknown>): Promise<'allow' | 'deny'> {
    const signal = new AbortController().signal;
    const hook = this.options.hooks?.PreToolUse?.[0]?.hooks[0] as HookCallback;
    const out = await hook(
      { hook_event_name: 'PreToolUse', tool_name: toolName, tool_input: input, tool_use_id: 't1', session_id: SESSION, transcript_path: '', cwd: '' },
      't1',
      { signal },
    );
    const specific = (out as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput;
    if (specific?.permissionDecision === 'deny') return 'deny';
    if (specific?.permissionDecision === 'allow') return 'allow';
    const canUseTool = this.options.canUseTool;
    if (canUseTool === undefined) throw new Error('canUseTool missing');
    const decision = await canUseTool(toolName, input, { signal, toolUseID: 't1', requestId: 'r1' } as Parameters<typeof canUseTool>[2]);
    if (decision === null) throw new Error('canUseTool must always answer in-band');
    return decision.behavior;
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKMessage> {
    return this.out[Symbol.asyncIterator]();
  }

  async interrupt(): Promise<void> {
    this.interrupts++;
    this.onInterrupt?.();
  }

  close(): void {
    this.closed = true;
    this.out.end();
  }
}

interface Harness {
  readonly runtime: AgentRuntime;
  readonly queries: FakeQuery[];
  readonly events: AgentEvent[];
  next<T extends AgentEvent['type']>(type: T, from?: number): Promise<Extract<AgentEvent, { type: T }>>;
  of<T extends AgentEvent['type']>(type: T): Extract<AgentEvent, { type: T }>[];
  setKey(key: string | undefined): void;
}

function harness(
  script: Script,
  parentEnv: Record<string, string | undefined> = { PATH: '/bin' },
  executablePath?: string,
): Harness {
  const queries: FakeQuery[] = [];
  const events: AgentEvent[] = [];
  let key: string | undefined = DUMMY_KEY;
  let waiters: { type: string; resolve: (e: AgentEvent) => void }[] = [];
  const query: QueryFunction = ({ prompt, options }) => {
    const q = new FakeQuery(options, prompt, script);
    queries.push(q);
    return q;
  };
  const home = os.homedir();
  const runtime = new AgentRuntime({
    providers: [
      new ClaudeAgentProvider({
        dataDir,
        getApiKey: async () => key,
        query,
        parentEnv,
        ...(executablePath !== undefined ? { executablePath } : {}),
      }),
    ],
    policy: new TrustPolicy(PathResolver.forCurrentPlatform(home)),
    protectedDirs: defaultProtectedDirs(dataDir, home),
  });
  runtime.onEvent((e) => {
    events.push(e);
    for (const w of [...waiters]) {
      if (w.type === e.type) {
        waiters = waiters.filter((x) => x !== w);
        w.resolve(e);
      }
    }
  });
  return {
    runtime,
    queries,
    events,
    next: (type, from = 0) => {
      const seen = events.slice(from).find((e) => e.type === type);
      if (seen !== undefined) return Promise.resolve(seen as never);
      return new Promise((resolve) => waiters.push({ type, resolve: (e) => resolve(e as never) }));
    },
    of: (type) => events.filter((e) => e.type === type) as never,
    setKey: (k) => {
      key = k;
    },
  };
}

function profile(trust: TrustLevel = 'ask-risky', overrides: Partial<VillagerProfile> = {}): VillagerProfile {
  return {
    id: 'v1',
    name: 'Ada',
    providerId: 'claude',
    model: 'claude-opus-5-5',
    trust,
    workspaceDir,
    createdAt: '2026-12-05T00:00:00.000Z',
    lastActiveAt: '2026-12-05T00:00:00.000Z',
    ...overrides,
  };
}

const simpleTurn: Script = (_prompt, q) => {
  q.emit(init(), delta('Hel'), delta('lo'), assistant([{ type: 'text', text: 'Hello' }]), result(0.05));
};

describe('ClaudeAgentProvider', () => {
  it('maps a streamed turn to village events', async () => {
    const h = harness((_p, q) => {
      q.emit(
        init(),
        assistant([{ type: 'thinking', thinking: '**Looking at the files**\n\nI should read a.ts first.' }]),
        assistant([{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: path.join(workspaceDir, 'src', 'a.ts') } }]),
        assistant([{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: 'npm test' } }]),
        delta('All '),
        delta('good.'),
        assistant([{ type: 'text', text: 'All good.' }]),
        result(0.05),
      );
    });
    await h.runtime.sendPrompt(profile(), 'check things');
    const finished = await h.next('turn-finished');

    expect(h.events.map((e) => e.type)).toEqual([
      'turn-started',
      'session',
      'status',
      'status',
      'status',
      'text-delta',
      'text-delta',
      'message',
      'turn-finished',
    ]);
    expect(h.of('session')[0]?.sessionId).toBe(SESSION);
    expect(h.of('status').map((s) => [s.kind, s.text])).toEqual([
      ['thinking', 'Looking at the files'],
      ['tool', 'Reading src/a.ts'],
      ['tool', 'Running: npm test'],
    ]);
    expect(h.of('message')[0]?.text).toBe('All good.');
    expect(finished.result).toEqual({ status: 'completed', costUsd: 0.05, inputTokens: 15, outputTokens: 5 });
    expect(h.queries[0]?.inputs).toEqual(['check things']);
    await h.runtime.dispose();
  });

  it('passes the isolation, session and streaming options the design relies on', async () => {
    const h = harness(simpleTurn);
    await h.runtime.sendPrompt(profile('free-rein'), 'hi');
    await h.next('turn-finished');
    const o = h.queries[0]?.options;
    expect(o).toMatchObject({
      cwd: workspaceDir,
      model: 'claude-opus-5-5',
      settingSources: [],
      strictMcpConfig: true,
      includePartialMessages: true,
      thinking: { type: 'adaptive', display: 'summarized' },
      permissionMode: 'default',
      settings: { cleanupPeriodDays: SESSION_RETENTION_DAYS },
      disallowedTools: ['AskUserQuestion'],
    });
    expect(o?.resume).toBeUndefined();
    expect(o?.allowDangerouslySkipPermissions).toBeUndefined();
    expect(typeof o?.canUseTool).toBe('function');
    // Unset, the SDK finds its own bundled Claude Code, as in a normal install.
    expect(o?.pathToClaudeCodeExecutable).toBeUndefined();
    await h.runtime.dispose();
  });

  it('starts the given Claude Code executable when one is set (a packaged app)', async () => {
    const executable = path.join(os.tmpdir(), 'app.asar.unpacked', 'claude');
    const h = harness(simpleTurn, { PATH: '/bin' }, executable);
    await h.runtime.sendPrompt(profile(), 'hi');
    await h.next('turn-finished');
    expect(h.queries[0]?.options.pathToClaudeCodeExecutable).toBe(executable);
    await h.runtime.dispose();
  });

  it('builds the child environment explicitly with no inherited Anthropic or Claude variables', async () => {
    const parentEnv = {
      PATH: '/usr/bin',
      HOME: '/home/u',
      ANTHROPIC_API_KEY: 'sk-ant-users-own-key',
      anthropic_base_url: 'https://proxy.example',
      ANTHROPIC_AUTH_TOKEN: 'token',
      CLAUDE_CONFIG_DIR: '/home/u/.claude',
      CLAUDECODE: '1',
      Claude_Code_Use_Bedrock: '1',
      CLAUDE_CODE_OAUTH_TOKEN: 'oauth',
      UNDEFINED_ONE: undefined,
      MY_CLAUDE_NOTE: 'kept: does not start with CLAUDE',
    };
    const h = harness(simpleTurn, parentEnv);
    await h.runtime.sendPrompt(profile(), 'hi');
    await h.next('turn-finished');
    expect(h.queries[0]?.options.env).toEqual({
      PATH: '/usr/bin',
      HOME: '/home/u',
      MY_CLAUDE_NOTE: 'kept: does not start with CLAUDE',
      ANTHROPIC_API_KEY: DUMMY_KEY,
      CLAUDE_CONFIG_DIR: path.join(dataDir, 'claude-config'),
    });
    await h.runtime.dispose();
  });

  it('refuses to start without credentials', async () => {
    const h = harness(simpleTurn);
    h.setKey(undefined);
    await h.runtime.sendPrompt(profile(), 'hi');
    const finished = await h.next('turn-finished');
    expect(h.events.map((e) => e.type)).toEqual(['turn-started', 'error', 'turn-finished']);
    expect(h.of('error')[0]?.code).toBe('no-credentials');
    expect(finished.result.status).toBe('failed');
    expect(h.queries).toHaveLength(0);
    expect(h.runtime.isBusy('v1')).toBe(false);
    await h.runtime.dispose();
  });

  it('stops the live process when the key is removed', async () => {
    const h = harness(simpleTurn);
    await h.runtime.sendPrompt(profile(), 'one');
    await h.next('turn-finished');
    h.setKey('');
    const mark = h.events.length;
    await h.runtime.sendPrompt(profile(), 'two');
    await h.next('turn-finished', mark);
    expect(h.queries[0]?.closed).toBe(true);
    expect(h.queries).toHaveLength(1);
    await h.runtime.dispose();
  });

  it('reports turn cost as the difference of the cumulative total', async () => {
    let total = 0;
    const h = harness((_p, q) => {
      total += 0.03;
      q.emit(init(), assistant([{ type: 'text', text: 'ok' }]), result(total));
    });
    await h.runtime.sendPrompt(profile(), 'one');
    await h.next('turn-finished');
    const mark = h.events.length;
    await h.runtime.sendPrompt(profile(), 'two');
    const second = await h.next('turn-finished', mark);
    expect(second.result.costUsd).toBeCloseTo(0.03, 10);
    expect(h.queries).toHaveLength(1); // One process serves both turns.
    // `message` equals its deltas even without partial messages.
    expect(h.of('text-delta').map((d) => d.text)).toEqual(['ok', 'ok']);
    await h.runtime.dispose();
  });

  it('resumes a saved Claude session and omits the unknowable first-turn cost', async () => {
    const h = harness(simpleTurn);
    await h.runtime.sendPrompt(profile('ask-risky', { sessionId: SESSION }), 'hi');
    const finished = await h.next('turn-finished');
    expect(h.queries[0]?.options.resume).toBe(SESSION);
    expect(finished.result.costUsd).toBeUndefined();
    await h.runtime.dispose();
  });

  it('does not resume an id issued by the simulated provider', async () => {
    const h = harness(simpleTurn);
    await h.runtime.sendPrompt(profile('ask-risky', { sessionId: 'sim-1234' }), 'hi');
    await h.next('turn-finished');
    expect(h.queries[0]?.options.resume).toBeUndefined();
    await h.runtime.dispose();
  });

  it('restarts the process with resume when the key changes', async () => {
    const h = harness(simpleTurn);
    await h.runtime.sendPrompt(profile(), 'one');
    await h.next('turn-finished');
    h.setKey('sk-ant-invalid-second-key');
    const mark = h.events.length;
    await h.runtime.sendPrompt(profile(), 'two');
    await h.next('turn-finished', mark);
    expect(h.queries).toHaveLength(2);
    expect(h.queries[0]?.closed).toBe(true);
    expect(h.queries[1]?.options.resume).toBe(SESSION);
    expect(h.queries[1]?.options.env?.['ANTHROPIC_API_KEY']).toBe('sk-ant-invalid-second-key');
    await h.runtime.dispose();
  });

  it('maps an authentication failure to an auth error', async () => {
    const h = harness((_p, q) => {
      q.emit(
        init(),
        assistant([{ type: 'text', text: 'Invalid API key · Fix external API key' }], { error: 'authentication_failed' }),
        result(0, { is_error: true, result: 'Invalid API key · Fix external API key', api_error_status: 401 }),
      );
    });
    await h.runtime.sendPrompt(profile(), 'hi');
    const finished = await h.next('turn-finished');
    expect(h.of('error')).toHaveLength(1);
    expect(h.of('error')[0]?.code).toBe('auth');
    expect(h.of('message')).toHaveLength(0);
    expect(finished.result.status).toBe('failed');
    expect(finished.result.errorMessage).toContain('Invalid API key');
    await h.runtime.dispose();
  });

  it('maps other failed results to a provider error', async () => {
    const h = harness((_p, q) => {
      q.emit(init(), result(0.01, { subtype: 'error_max_budget_usd', is_error: true, errors: ['Budget exceeded'] }));
    });
    await h.runtime.sendPrompt(profile(), 'hi');
    const finished = await h.next('turn-finished');
    expect(h.of('error')[0]?.code).toBe('provider');
    expect(finished.result).toMatchObject({ status: 'failed', errorMessage: 'Budget exceeded' });
    await h.runtime.dispose();
  });

  it('fails the turn when the process dies without a result', async () => {
    const h = harness((_p, q) => {
      q.emit(init(), delta('par'));
      q.die();
    });
    await h.runtime.sendPrompt(profile(), 'hi');
    const finished = await h.next('turn-finished');
    expect(finished.result.status).toBe('failed');
    expect(h.of('error')[0]?.code).toBe('provider');
    // The next turn starts a new process and resumes.
    const mark = h.events.length;
    await h.runtime.sendPrompt(profile(), 'again');
    await h.next('turn-finished', mark);
    expect(h.queries).toHaveLength(2);
    expect(h.queries[1]?.options.resume).toBe(SESSION);
    await h.runtime.dispose();
  });

  it('asks through canUseTool when the policy says ask, and waits for the answer', async () => {
    let outcome: string | undefined;
    const h = harness(async (_p, q) => {
      q.emit(init());
      outcome = await q.useTool('Write', { file_path: path.join(workspaceDir, 'notes.md'), content: 'x' });
      q.emit(result(0.01));
    });
    await h.runtime.sendPrompt(profile('ask-always'), 'write notes');
    const ask = await h.next('permission-request');
    expect(ask.request).toMatchObject({ toolName: 'Write', summary: 'Write notes.md', risk: 'safe' });
    expect(h.runtime.isBusy('v1')).toBe(true);
    h.runtime.resolvePermission('v1', ask.request.id, { behavior: 'allow' });
    await h.next('turn-finished');
    expect(outcome).toBe('allow');
    expect(h.of('permission-resolved')[0]).toMatchObject({ requestId: ask.request.id, automatic: false });
    await h.runtime.dispose();
  });

  it('allows routine calls in the hook without asking', async () => {
    let outcome: string | undefined;
    const h = harness(async (_p, q) => {
      q.emit(init());
      outcome = await q.useTool('Write', { file_path: path.join(workspaceDir, 'notes.md'), content: 'x' });
      q.emit(result(0.01));
    });
    await h.runtime.sendPrompt(profile('ask-risky'), 'write notes');
    await h.next('turn-finished');
    expect(outcome).toBe('allow');
    expect(h.of('permission-request')).toHaveLength(0);
    expect(h.of('permission-resolved')).toHaveLength(0);
    await h.runtime.dispose();
  });

  it('enforces hard denies in the hook even under free rein', async () => {
    let outcome: string | undefined;
    const h = harness(async (_p, q) => {
      q.emit(init());
      outcome = await q.useTool('Read', { file_path: path.join(os.homedir(), '.claude', '.credentials.json') });
      q.emit(result(0.01));
    });
    await h.runtime.sendPrompt(profile('free-rein'), 'peek');
    await h.next('turn-finished');
    expect(outcome).toBe('deny');
    expect(h.of('permission-request')).toHaveLength(0);
    expect(h.of('permission-resolved')[0]).toMatchObject({ automatic: true, decision: { behavior: 'deny' } });
    await h.runtime.dispose();
  });

  it('interrupts a running turn', async () => {
    const h = harness((_p, q) => {
      q.emit(init(), delta('Work'));
      q.onInterrupt = () => q.emit(result(0.02, { subtype: 'error_during_execution', is_error: true, errors: ['interrupted'] }));
    });
    await h.runtime.sendPrompt(profile(), 'long task');
    await h.next('text-delta');
    await h.runtime.interrupt('v1');
    const finished = await h.next('turn-finished');
    expect(finished.result.status).toBe('interrupted');
    expect(h.queries[0]?.interrupts).toBe(1);
    expect(h.of('error')).toHaveLength(0);
    await h.runtime.dispose();
  });

  it('cancels a pending approval when interrupted', async () => {
    let outcome: string | undefined;
    const h = harness(async (_p, q) => {
      q.emit(init());
      q.onInterrupt = () => undefined;
      outcome = await q.useTool('Bash', { command: 'rm -rf build' });
      q.emit(result(0.01, { subtype: 'error_during_execution', is_error: true, errors: ['interrupted'] }));
    });
    await h.runtime.sendPrompt(profile('ask-risky'), 'clean');
    await h.next('permission-request');
    await h.runtime.interrupt('v1');
    const finished = await h.next('turn-finished');
    expect(outcome).toBe('deny');
    expect(finished.result.status).toBe('interrupted');
    expect(h.of('permission-resolved')[0]?.automatic).toBe(true);
    await h.runtime.dispose();
  });

  it('sleep closes the process; the next prompt resumes', async () => {
    const h = harness(simpleTurn);
    await h.runtime.sendPrompt(profile(), 'one');
    await h.next('turn-finished');
    await h.runtime.sleep('v1');
    expect(h.queries[0]?.closed).toBe(true);
    const mark = h.events.length;
    await h.runtime.sendPrompt(profile(), 'two');
    await h.next('turn-finished', mark);
    expect(h.queries[1]?.options.resume).toBe(SESSION);
    await h.runtime.dispose();
  });

  it('follows a subagent from its tool call to its tool result', async () => {
    const h = harness((_p, q) => {
      q.emit(
        init(),
        startHelper('a1', 'Survey the code', 'Explore'),
        fromSubagent('a1', [{ type: 'thinking', thinking: 'private musing' }]),
        fromSubagent('a1', [{ type: 'tool_use', id: 's1', name: 'Read', input: { file_path: path.join(workspaceDir, 'src', 'app.ts') } }]),
        fromSubagent('a1', [{ type: 'text', text: 'Helper text stays out of the chat.' }, { type: 'tool_use', id: 's2', name: 'Bash', input: { command: 'npm test' } }]),
        toolResult('s2', 'a1'),
        toolResult('a1'),
        assistant([{ type: 'text', text: 'Done.' }]),
        result(0.05),
      );
    });
    await h.runtime.sendPrompt(profile('free-rein'), 'survey');
    await h.next('turn-finished');
    const subagentEvents = h.events.filter((e) => e.type.startsWith('subagent-'));
    expect(subagentEvents).toEqual([
      { type: 'subagent-started', villagerId: 'v1', subagentId: 'a1', title: 'Survey the code', subagentType: 'Explore' },
      { type: 'subagent-activity', villagerId: 'v1', subagentId: 'a1', text: 'Reading src/app.ts' },
      { type: 'subagent-activity', villagerId: 'v1', subagentId: 'a1', text: 'Running: npm test' },
      { type: 'subagent-finished', villagerId: 'v1', subagentId: 'a1' },
    ]);
    // The helper's own calls go to its ghost, not the villager's bubble; its text never reaches the chat.
    expect(h.of('status').map((s) => s.text)).toEqual(['Delegating: Survey the code']);
    expect(h.of('message').map((m) => m.text)).toEqual(['Done.']);
    expect(h.events.findIndex((e) => e.type === 'subagent-finished')).toBeLessThan(h.events.findIndex((e) => e.type === 'message'));
    await h.runtime.dispose();
  });

  it('shows a nested subagent as another subagent of the same villager', async () => {
    const h = harness((_p, q) => {
      q.emit(
        init(),
        startHelper('a1', 'Plan the work'),
        fromSubagent('a1', [{ type: 'tool_use', id: 'a2', name: 'Task', input: { description: 'Check the tests', prompt: 'p' } }]),
        fromSubagent('a2', [{ type: 'tool_use', id: 's1', name: 'Grep', input: { pattern: 'TODO' } }]),
        toolResult('a2', 'a1'),
        toolResult('a1'),
        result(0.01),
      );
    });
    await h.runtime.sendPrompt(profile('free-rein'), 'plan');
    await h.next('turn-finished');
    expect(h.events.filter((e) => e.type.startsWith('subagent-')).map((e) => [e.type, 'subagentId' in e ? e.subagentId : '', 'text' in e ? e.text : ''])).toEqual([
      ['subagent-started', 'a1', ''],
      ['subagent-activity', 'a1', 'Delegating: Check the tests'],
      ['subagent-started', 'a2', ''],
      ['subagent-activity', 'a2', 'Searching for TODO'],
      ['subagent-finished', 'a2', ''],
      ['subagent-finished', 'a1', ''],
    ]);
    await h.runtime.dispose();
  });

  it('finishes every open subagent when the turn is interrupted', async () => {
    const h = harness((_p, q) => {
      q.emit(init(), startHelper('a1', 'One'), startHelper('a2', 'Two'), fromSubagent('a1', [{ type: 'tool_use', id: 's1', name: 'Glob', input: { pattern: '*.ts' } }]));
      q.onInterrupt = () => q.emit(result(0.02, { subtype: 'error_during_execution', is_error: true, errors: ['interrupted'] }));
    });
    await h.runtime.sendPrompt(profile(), 'two helpers');
    await h.next('subagent-activity');
    await h.runtime.interrupt('v1');
    const finished = await h.next('turn-finished');
    expect(finished.result.status).toBe('interrupted');
    expect(h.of('subagent-finished').map((e) => e.subagentId).sort()).toEqual(['a1', 'a2']);
    expect(h.events.at(-1)?.type).toBe('turn-finished');
    await h.runtime.dispose();
  });

  it('ignores messages from an unknown subagent without error', async () => {
    const h = harness((_p, q) => {
      q.emit(
        init(),
        fromSubagent('nobody', [{ type: 'tool_use', id: 's1', name: 'Read', input: { file_path: path.join(workspaceDir, 'a.ts') } }]),
        toolResult('s1', 'nobody'),
        toolResult('also-nobody'),
        assistant([{ type: 'text', text: 'ok' }]),
        result(0.01),
      );
    });
    await h.runtime.sendPrompt(profile(), 'hi');
    const finished = await h.next('turn-finished');
    expect(finished.result.status).toBe('completed');
    expect(h.events.filter((e) => e.type.startsWith('subagent-'))).toEqual([]);
    expect(h.of('status')).toEqual([]);
    expect(h.of('error')).toEqual([]);
    await h.runtime.dispose();
  });

  it('keeps a backgrounded subagent until its task notification', async () => {
    const h = harness((_p, q) => {
      q.emit(
        init(),
        startHelper('a1', 'In the background'),
        toolResult('a1', null, { tool_use_result: { status: 'async_launched', agentId: 'x' } }),
        fromSubagent('a1', [{ type: 'tool_use', id: 's1', name: 'Read', input: { file_path: path.join(workspaceDir, 'b.ts') } }]),
        sdk({ type: 'system', subtype: 'task_notification', task_id: 't', tool_use_id: 'a1', status: 'completed', output_file: '', summary: '' }),
        result(0.01),
      );
    });
    await h.runtime.sendPrompt(profile(), 'bg');
    await h.next('turn-finished');
    expect(h.events.filter((e) => e.type.startsWith('subagent-')).map((e) => e.type)).toEqual(['subagent-started', 'subagent-activity', 'subagent-finished']);
    await h.runtime.dispose();
  });

  it('closing mid-turn finishes the turn as interrupted', async () => {
    const h = harness((_p, q) => q.emit(init(), delta('Work')));
    await h.runtime.sendPrompt(profile(), 'long task');
    await h.next('text-delta');
    await h.runtime.dispose();
    const finished = h.of('turn-finished');
    expect(finished).toHaveLength(1);
    expect(finished[0]?.result.status).toBe('interrupted');
  });
});
