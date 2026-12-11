import * as os from 'node:os';
import * as path from 'node:path';
import type { HookCallback, Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentEvent, TrustLevel, VillagerProfile } from '@agentverse/protocol';
import { AgentRuntime, defaultProtectedDirs } from '../runtime.js';
import { PathResolver } from '../trust/path-resolver.js';
import { TrustPolicy } from '../trust/trust-policy.js';
import { type ScheduleIdle } from './idle-processes.js';
import { AsyncQueue } from './async-queue.js';
import { ClaudeAgentProvider, type QueryFunction, type QueryHandle } from './claude-provider.js';

/** A fake key that lets scripted queries start without credentials. */
export const DUMMY_KEY = 'sk-ant-invalid-smoke-test';
/** The SDK session id reused by scripted queries. */
export const SESSION = '5b3f2c1a-8d4e-4f6b-9a7c-2e1d0f9b8a6c';
/** An inert data path for scripted provider sessions. */
export const dataDir = path.join(os.tmpdir(), 'agents-claude-test-data');
/** An inert working directory for permission checks. */
export const workspaceDir = path.join(os.tmpdir(), 'agents-claude-test-ws');

// ---- Scripted SDK messages. The SDK types are large; tests build only the fields we read. ----
/** Creates an SDK event with the harness session id. */
export const sdk = (m: Record<string, unknown>): SDKMessage => ({ session_id: SESSION, uuid: 'u', ...m }) as unknown as SDKMessage;
/** Creates the SDK startup event. */
export const init = (): SDKMessage => sdk({ type: 'system', subtype: 'init', apiKeySource: 'ANTHROPIC_API_KEY' });
/** Creates a text delta for a streamed reply. */
export const delta = (text: string): SDKMessage =>
  sdk({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
/** Creates a top-level assistant message. */
export const assistant = (content: unknown[], extra: Record<string, unknown> = {}): SDKMessage =>
  sdk({ type: 'assistant', parent_tool_use_id: null, message: { content }, ...extra });
/** Creates an assistant message linked to a helper tool call. */
export const fromSubagent = (parent: string, content: unknown[]): SDKMessage =>
  sdk({ type: 'assistant', parent_tool_use_id: parent, message: { content } });
/** Creates the result of an SDK tool call. */
export const toolResult = (toolUseId: string, parent: string | null = null, extra: Record<string, unknown> = {}): SDKMessage =>
  sdk({ type: 'user', parent_tool_use_id: parent, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: toolUseId, content: 'report' }] }, ...extra });
/** Creates the assistant message that starts a helper. */
export const startHelper = (id: string, description: string, subagentType?: string): SDKMessage =>
  assistant([{ type: 'tool_use', id, name: 'Agent', input: { description, prompt: 'Do the thing in detail.', ...(subagentType ? { subagent_type: subagentType } : {}) } }]);
/** Creates the SDK result that ends a turn. */
export const result = (totalCost: number, extra: Record<string, unknown> = {}): SDKMessage =>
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

/** Plays the SDK response to a prompt in tests. */
export type Script = (prompt: string, q: FakeQuery) => Promise<void> | void;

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

/** Wires the runtime to scripted queries and captures its events. */
export function harness(
  script: Script,
  parentEnv: Record<string, string | undefined> = { PATH: '/bin' },
  executablePath?: string,
  scheduleIdle: ScheduleIdle = () => () => {},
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
    scheduleIdle,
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

/** Creates a test villager with optional profile overrides. */
export function profile(trust: TrustLevel = 'ask-risky', overrides: Partial<VillagerProfile> = {}): VillagerProfile {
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
