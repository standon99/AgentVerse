import * as path from 'node:path';
import {
  query as sdkQuery,
  type CanUseTool,
  type HookCallback,
  type Options,
  type PermissionMode,
  type SDKMessage,
  type SDKResultMessage,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type {
  AgentErrorCode,
  AgentEvent,
  AgentLibraryAccess,
  PermissionDecision,
  PermissionRequestId,
  TrustLevel,
  TurnResult,
  VillagerId,
  VillagerProfile,
} from '@agentverse/protocol';
import type { PermissionBroker } from '../permission-broker.js';
import type { AgentProvider, AgentSession, OpenSessionParams } from '../provider.js';
import { AsyncQueue } from './async-queue.js';
import { buildChildEnvironment } from './child-environment.js';
import { isLibraryTool, LIBRARY_SERVER, LIBRARY_SYSTEM_PROMPT, LIBRARY_TOOLS, libraryActivity, libraryServer } from './library-tools.js';

/** The part of the SDK's `Query` this provider uses. The real `query` satisfies it. */
export interface QueryHandle extends AsyncIterable<SDKMessage> {
  interrupt(): Promise<unknown>;
  close(): void;
}

export type QueryFunction = (params: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => QueryHandle;

export interface ClaudeProviderOptions {
  /** App-owned directory; Claude Code's config lives in `<dataDir>/claude-config`. */
  readonly dataDir: string;
  /** Called for every turn and never cached, so removing the key takes effect at once. */
  readonly getApiKey: () => Promise<string | undefined>;
  /** Injected so tests can feed scripted SDK messages. Defaults to the SDK's `query`. */
  readonly query?: QueryFunction;
  /** The environment the child's is derived from. Defaults to `process.env`. */
  readonly parentEnv?: Readonly<Record<string, string | undefined>>;
  /** The Claude Code executable to start. Undefined lets the SDK find its bundled one. */
  readonly executablePath?: string;
  /** Extra options merged last, for diagnostics only (for example a debug file). */
  readonly extraOptions?: Partial<Options>;
}

/**
 * Transcripts are kept as long as the villager exists; the app deletes them with the villager.
 * Claude Code has no "never" value (0 fails validation, minimum 1, no maximum), so we pass
 * roughly a century through the `settings` option, which lands in the flag-settings layer and
 * applies even though no settings files are loaded.
 */
export const SESSION_RETENTION_DAYS = 36500;

/**
 * Permission mode per trust level. All three use `default` on purpose:
 * - Our PreToolUse hook runs for every call and returns an explicit allow, deny or ask from the
 *   trust policy, so the policy, not the mode, is the single approver.
 * - `acceptEdits` and `bypassPermissions` would add a second, coarser approver whose
 *   auto-approvals skip `canUseTool`; with `bypassPermissions` our hook's "ask" would also
 *   depend on undocumented interplay. Free rein is expressed by the policy allowing calls.
 * - `default` keeps manual approval through `canUseTool`, which can wait indefinitely; `dontAsk`
 *   would turn every "ask" into a denial, and `auto` depends on a classifier we do not control.
 */
export function permissionModeFor(trust: TrustLevel): PermissionMode {
  switch (trust) {
    case 'ask-always':
    case 'ask-risky':
    case 'free-rein':
      return 'default';
  }
}

/** Session ids Claude Code issues are UUIDs; anything else (a simulated id) starts fresh. */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ClaudeAgentProvider implements AgentProvider {
  readonly id = 'claude' as const;

  constructor(private readonly options: ClaudeProviderOptions) {}

  async openSession(params: OpenSessionParams): Promise<AgentSession> {
    const resume =
      params.resumeSessionId !== undefined && UUID_PATTERN.test(params.resumeSessionId) ? params.resumeSessionId : undefined;
    return new ClaudeSession({
      profile: params.profile,
      resumeSessionId: resume,
      emit: params.emit,
      permissions: params.permissions,
      getApiKey: this.options.getApiKey,
      query: this.options.query ?? sdkQuery,
      parentEnv: this.options.parentEnv ?? process.env,
      configDir: path.join(this.options.dataDir, 'claude-config'),
      executablePath: this.options.executablePath,
      extraOptions: this.options.extraOptions ?? {},
      library: params.library,
    });
  }
}

interface ClaudeSessionDeps {
  readonly profile: Readonly<VillagerProfile>;
  readonly resumeSessionId: string | undefined;
  readonly emit: (event: AgentEvent) => void;
  readonly permissions: PermissionBroker;
  readonly getApiKey: () => Promise<string | undefined>;
  readonly query: QueryFunction;
  readonly parentEnv: Readonly<Record<string, string | undefined>>;
  readonly configDir: string;
  readonly executablePath: string | undefined;
  readonly extraOptions: Partial<Options>;
  readonly library: AgentLibraryAccess | undefined;
}

interface TurnState {
  readonly resolve: () => void;
  /** The process serving this turn; messages from any other (an old, closing one) are ignored. */
  owner: LiveProcess | undefined;
  interrupted: boolean;
  /** An error event was already emitted for this turn; do not emit a second one. */
  errorReported: boolean;
  /** Text streamed since the last completed message, to keep `message` equal to its deltas. */
  streamed: string;
  /** Helper agents still running, by the id of the tool call that started them; true once backgrounded. */
  readonly subagents: Map<string, boolean>;
}

/** Claude Code's tool for starting a helper agent: `Agent` today, `Task` in older versions. */
const SUBAGENT_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);
const MAX_SUBAGENT_TITLE = 80;

interface LiveProcess {
  readonly handle: QueryHandle;
  readonly input: AsyncQueue<SDKUserMessage>;
  readonly apiKey: string;
  /** Whether this process was started with the library tools; a change restarts it with `resume`. */
  readonly libraryOn: boolean;
  /** Total cost reported by this process so far; undefined until known (see `finishFromResult`). */
  costBaseline: number | undefined;
  pump: Promise<void>;
}

const STDERR_LINES = 20;

/**
 * One villager's conversation with Claude Code. A child process is started on the first turn
 * and fed prompts through streaming input until the session is closed; it is restarted with
 * `resume` when it dies or when the API key changes.
 */
class ClaudeSession implements AgentSession {
  private process: LiveProcess | undefined;
  private currentKey: string | undefined;
  private turn: TurnState | undefined;
  private sessionId: string | undefined;
  private readonly stderrTail: string[] = [];
  private readonly villagerId: VillagerId;
  /** Whether a `session` event went out for the current id. */
  private announced = false;

  constructor(private readonly deps: ClaudeSessionDeps) {
    this.villagerId = deps.profile.id;
    this.sessionId = deps.resumeSessionId;
  }

  async runTurn(prompt: string): Promise<void> {
    const emit = this.emit;
    emit({ type: 'turn-started', villagerId: this.villagerId });

    let apiKey: string | undefined;
    try {
      apiKey = await this.deps.getApiKey();
    } catch {
      apiKey = undefined;
    }
    if (apiKey === undefined || apiKey.trim() === '') {
      // Never start Claude Code without a key: it would fall back to whatever login it can find.
      // A removed key must not keep living in a child process either.
      await this.stopProcess();
      const message = 'No API key is set. Add an Anthropic API key in Town hall Settings to wake this villager.';
      emit({ type: 'error', villagerId: this.villagerId, code: 'no-credentials', message });
      emit({ type: 'turn-finished', villagerId: this.villagerId, result: { status: 'failed', errorMessage: message } });
      return;
    }

    this.currentKey = apiKey;
    return new Promise<void>((resolve) => {
      const turn: TurnState = { resolve, owner: undefined, interrupted: false, errorReported: false, streamed: '', subagents: new Map() };
      this.turn = turn;
      try {
        const live = this.ensureProcess(apiKey);
        turn.owner = live;
        live.input.push({
          type: 'user',
          message: { role: 'user', content: prompt },
          parent_tool_use_id: null,
        });
      } catch (err) {
        this.reportError('provider', `Could not start Claude Code: ${errorText(err)}`);
        this.finishTurn({ status: 'failed', errorMessage: errorText(err) });
      }
    });
  }

  resolvePermission(requestId: PermissionRequestId, decision: PermissionDecision): boolean {
    return this.deps.permissions.resolve(requestId, decision);
  }

  async interrupt(): Promise<void> {
    const turn = this.turn;
    if (turn === undefined) return;
    turn.interrupted = true;
    this.deps.permissions.cancelAll('The turn was interrupted.');
    try {
      await this.process?.handle.interrupt();
    } catch {
      // The process may already be gone; the pump then finishes the turn.
    }
  }

  async close(): Promise<void> {
    if (this.turn !== undefined) this.turn.interrupted = true;
    this.deps.permissions.cancelAll('The villager went to sleep.');
    await this.stopProcess();
  }

  private ensureProcess(apiKey: string): LiveProcess {
    // The library tools are offered only while this villager's switch is on and a library stands.
    const libraryOn = this.deps.library?.enabledFor(this.villagerId) === true;
    if (this.process !== undefined && this.process.apiKey === apiKey && this.process.libraryOn === libraryOn && !this.process.input.isEnded) {
      return this.process;
    }
    if (this.process !== undefined) {
      // The key changed: the old process must not serve another turn with stale credentials.
      void this.stopProcess();
    }
    const input = new AsyncQueue<SDKUserMessage>();
    const handle = this.deps.query({ prompt: input, options: this.buildOptions(apiKey, libraryOn) });
    const live: LiveProcess = {
      handle,
      input,
      apiKey,
      libraryOn,
      // A resumed session's first result carries the totals saved in its transcript, so the
      // first turn's own cost is unknowable; a fresh session starts from zero.
      costBaseline: this.sessionId === undefined ? 0 : undefined,
      pump: Promise.resolve(),
    };
    live.pump = this.consume(live);
    this.process = live;
    return live;
  }

  private async stopProcess(): Promise<void> {
    const live = this.process;
    if (live === undefined) return;
    this.process = undefined;
    live.input.end();
    try {
      live.handle.close();
    } catch {
      // Already closed.
    }
    await live.pump;
  }

  private buildOptions(apiKey: string, libraryOn: boolean): Options {
    const { profile, library } = this.deps;
    return {
      cwd: profile.workspaceDir,
      model: profile.model,
      env: buildChildEnvironment(this.deps.parentEnv, apiKey, this.deps.configDir),
      // Isolation: no user, project or local settings files, so neither the user's Claude Code
      // setup nor a workspace's .claude/settings.json can add rules, hooks or a key helper.
      settingSources: [],
      strictMcpConfig: true,
      settings: { cleanupPeriodDays: SESSION_RETENTION_DAYS },
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      includePartialMessages: true,
      thinking: { type: 'adaptive', display: 'summarized' },
      permissionMode: permissionModeFor(profile.trust),
      // The village has no question UI yet; without the tool Claude states its assumptions.
      disallowedTools: ['AskUserQuestion'],
      hooks: { PreToolUse: [{ hooks: [this.preToolUse], onFailure: 'block' }] },
      canUseTool: this.canUseTool,
      stderr: (data: string) => {
        this.stderrTail.push(...data.split(/\r?\n/).filter((l) => l.trim() !== ''));
        if (this.stderrTail.length > STDERR_LINES) this.stderrTail.splice(0, this.stderrTail.length - STDERR_LINES);
      },
      ...(this.sessionId !== undefined ? { resume: this.sessionId } : {}),
      ...(libraryOn && library !== undefined ? {
        // Two in-process tools that touch only the library, allowed without asking (see preToolUse).
        systemPrompt: { type: 'preset', preset: 'claude_code', append: LIBRARY_SYSTEM_PROMPT },
        mcpServers: { [LIBRARY_SERVER]: libraryServer(library, this.villagerId) },
        allowedTools: [...LIBRARY_TOOLS],
      } satisfies Partial<Options> : {}),
      ...(this.deps.executablePath !== undefined ? { pathToClaudeCodeExecutable: this.deps.executablePath } : {}),
      ...this.deps.extraOptions,
    };
  }

  /**
   * Runs for every tool call, including those a mode or allow rule would approve, so hard
   * denies always hold. "ask" hands the call to `canUseTool`, which waits for the user.
   */
  private readonly preToolUse: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {};
    if (isLibraryTool(input.tool_name)) {
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'The village library tools touch only the library.' } };
    }
    const call = { toolName: input.tool_name, input: asRecord(input.tool_input) };
    const judgement = this.deps.permissions.judge(call);
    if (judgement.verdict === 'deny') {
      const decision = this.deps.permissions.recordAutomaticDenial(judgement);
      return {
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason: decision.behavior === 'deny' ? (decision.message ?? 'Refused.') : 'Refused.',
        },
      };
    }
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: judgement.verdict,
        permissionDecisionReason: `Village trust policy: ${judgement.verdict}`,
      },
    };
  };

  /** Reached for calls our hook marked "ask", or that Claude Code insists on confirming. */
  private readonly canUseTool: CanUseTool = async (toolName, toolInput, options) => {
    if (isLibraryTool(toolName)) return { behavior: 'allow', updatedInput: toolInput };
    const decision = await this.deps.permissions.authorize(
      { toolName, input: toolInput },
      { forceAsk: true, signal: options.signal },
    );
    if (decision.behavior === 'allow') return { behavior: 'allow', updatedInput: toolInput };
    return { behavior: 'deny', message: decision.message ?? 'The user declined this action.' };
  };

  private async consume(live: LiveProcess): Promise<void> {
    try {
      for await (const message of live.handle) {
        this.onMessage(message, live);
      }
    } catch (err) {
      if (this.turn?.owner === live && !this.turn.interrupted) {
        const text = errorText(err);
        this.reportError(looksLikeAuthFailure(text) ? 'auth' : 'provider', withStderr(text, this.stderrTail));
      }
    } finally {
      if (this.process === live) this.process = undefined;
      live.input.end();
      if (this.turn?.owner === live) {
        const interrupted = this.turn.interrupted;
        const errorMessage = withStderr('Claude Code stopped before the turn finished.', this.stderrTail);
        if (!interrupted && !this.turn.errorReported) this.reportError('provider', errorMessage);
        this.finishTurn(interrupted ? { status: 'interrupted' } : { status: 'failed', errorMessage });
      }
    }
  }

  private onMessage(message: SDKMessage, live: LiveProcess): void {
    if ('session_id' in message && typeof message.session_id === 'string' && message.session_id !== '') {
      this.noteSession(message.session_id);
    }
    const turn = this.turn?.owner === live ? this.turn : undefined;
    switch (message.type) {
      case 'stream_event': {
        if (turn === undefined || message.parent_tool_use_id !== null) return;
        const event = message.event;
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          turn.streamed += event.delta.text;
          this.emit({ type: 'text-delta', villagerId: this.villagerId, text: event.delta.text });
        }
        return;
      }
      case 'assistant': {
        if (message.error !== undefined) {
          const text = textOf(message.message.content) || message.error;
          if (message.error === 'authentication_failed') this.reportError('auth', text);
          else if (message.error !== 'max_output_tokens') this.reportError('provider', text);
          if (turn !== undefined) turn.streamed = '';
          return;
        }
        if (turn === undefined) return;
        const parent = message.parent_tool_use_id;
        if (parent === null) this.onAssistantContent(turn, message.message.content);
        else if (turn.subagents.has(parent)) this.onSubagentContent(turn, parent, message.message.content);
        return;
      }
      case 'user': {
        if (turn !== undefined) this.onToolResults(turn, message);
        return;
      }
      case 'system': {
        // A backgrounded helper's real end: its tool result only said it had been launched.
        const notice = asRecord(message);
        const id = notice['tool_use_id'];
        if (turn !== undefined && notice['subtype'] === 'task_notification' && typeof id === 'string' && turn.subagents.has(id)) {
          this.finishSubagent(turn, id);
        }
        return;
      }
      case 'auth_status': {
        if (message.error !== undefined && message.error !== '') this.reportError('auth', message.error);
        return;
      }
      case 'result':
        if (turn !== undefined) this.finishFromResult(turn, message, live);
        return;
      default:
        return;
    }
  }

  private onAssistantContent(turn: TurnState, content: readonly unknown[]): void {
    const emit = this.deps.emit;
    const texts: string[] = [];
    for (const raw of content) {
      const block = asRecord(raw);
      if (block['type'] === 'thinking' && typeof block['thinking'] === 'string') {
        const line = headline(block['thinking']);
        if (line !== '') emit({ type: 'status', villagerId: this.villagerId, kind: 'thinking', text: line });
      } else if (block['type'] === 'tool_use' && typeof block['name'] === 'string') {
        const judgement = this.deps.permissions.judge({ toolName: block['name'], input: asRecord(block['input']) });
        emit({ type: 'status', villagerId: this.villagerId, kind: 'tool', text: libraryActivity(block['name']) ?? judgement.activity });
        if (SUBAGENT_TOOLS.has(block['name'])) this.startSubagent(turn, block);
      } else if (block['type'] === 'text' && typeof block['text'] === 'string') {
        texts.push(block['text']);
      }
    }
    const text = texts.join('');
    if (text === '') return;
    // `message` must equal the deltas before it; top up when partial messages were missed.
    const streamed = turn.streamed;
    if (text.startsWith(streamed) && text.length > streamed.length) {
      emit({ type: 'text-delta', villagerId: this.villagerId, text: text.slice(streamed.length) });
    }
    turn.streamed = '';
    emit({ type: 'message', villagerId: this.villagerId, text });
  }

  /** A helper's own tool calls become its activity lines; its thinking and text stay private to it. */
  private onSubagentContent(turn: TurnState, subagentId: string, content: readonly unknown[]): void {
    for (const raw of content) {
      const block = asRecord(raw);
      if (block['type'] !== 'tool_use' || typeof block['name'] !== 'string') continue;
      const judgement = this.deps.permissions.judge({ toolName: block['name'], input: asRecord(block['input']) });
      this.emit({ type: 'subagent-activity', villagerId: this.villagerId, subagentId, text: judgement.activity });
      if (SUBAGENT_TOOLS.has(block['name'])) this.startSubagent(turn, block);
    }
  }

  /** A tool result for a helper's starting call ends it, unless the result only says it went to the background. */
  private onToolResults(turn: TurnState, message: Extract<SDKMessage, { type: 'user' }>): void {
    const parent = message.parent_tool_use_id;
    if (parent !== null && !turn.subagents.has(parent)) return;
    const content = asRecord(message.message)['content'];
    if (!Array.isArray(content)) return;
    const launched = asRecord(asRecord(message)['tool_use_result'])['status'] === 'async_launched';
    for (const raw of content) {
      const block = asRecord(raw);
      const id = block['tool_use_id'];
      if (block['type'] !== 'tool_result' || typeof id !== 'string' || !turn.subagents.has(id)) continue;
      if (launched) turn.subagents.set(id, true);
      else this.finishSubagent(turn, id);
    }
  }

  private startSubagent(turn: TurnState, block: Record<string, unknown>): void {
    const id = block['id'];
    if (typeof id !== 'string' || id === '' || turn.subagents.has(id)) return;
    const input = asRecord(block['input']);
    const description = typeof input['description'] === 'string' ? input['description'].replace(/\s+/g, ' ').trim() : '';
    const title = description === '' ? 'A helper' : description.length > MAX_SUBAGENT_TITLE ? `${description.slice(0, MAX_SUBAGENT_TITLE - 1)}…` : description;
    const type = typeof input['subagent_type'] === 'string' && input['subagent_type'].trim() !== '' ? input['subagent_type'].trim() : undefined;
    turn.subagents.set(id, false);
    this.emit({ type: 'subagent-started', villagerId: this.villagerId, subagentId: id, title, ...(type !== undefined ? { subagentType: type } : {}) });
  }

  private finishSubagent(turn: TurnState, subagentId: string): void {
    if (!turn.subagents.delete(subagentId)) return;
    this.emit({ type: 'subagent-finished', villagerId: this.villagerId, subagentId });
  }

  private finishFromResult(turn: TurnState, result: SDKResultMessage, live: LiveProcess): void {
    let costUsd: number | undefined;
    if (live.costBaseline !== undefined) costUsd = Math.max(0, result.total_cost_usd - live.costBaseline);
    live.costBaseline = result.total_cost_usd; // Cumulative across turns in streaming-input sessions.

    const usage = asRecord(result.usage);
    const num = (key: string): number => (typeof usage[key] === 'number' ? (usage[key] as number) : 0);
    const inputTokens = num('input_tokens') + num('cache_creation_input_tokens') + num('cache_read_input_tokens');
    const outputTokens = num('output_tokens');

    const succeeded = result.subtype === 'success' && !result.is_error;
    const base = { inputTokens, outputTokens, ...(costUsd !== undefined ? { costUsd } : {}) };
    if (turn.interrupted) return this.finishTurn({ status: 'interrupted', ...base });
    if (succeeded) return this.finishTurn({ status: 'completed', ...base });

    const errorMessage =
      (result.subtype === 'success' ? result.result : result.errors.join('; ')) || `Claude Code ended the turn: ${result.subtype}`;
    const status = result.subtype === 'success' ? result.api_error_status : undefined;
    const auth = status === 401 || looksLikeAuthFailure(errorMessage);
    this.reportError(auth ? 'auth' : 'provider', errorMessage);
    this.finishTurn({ status: 'failed', errorMessage, ...base });
  }

  private finishTurn(result: TurnResult): void {
    const turn = this.turn;
    if (turn === undefined) return;
    this.turn = undefined;
    // Helpers end with their turn, however it ended; a backgrounded one is no longer followed.
    for (const id of [...turn.subagents.keys()]) this.finishSubagent(turn, id);
    this.emit({ type: 'turn-finished', villagerId: this.villagerId, result });
    turn.resolve();
  }

  private readonly emit = (event: AgentEvent): void => {
    const key = this.currentKey;
    if (!key) {
      this.deps.emit(event);
      return;
    }
    const encodedEvent = JSON.stringify(event);
    if (!encodedEvent.includes(JSON.stringify(key).slice(1, -1))) {
      this.deps.emit(event);
      return;
    }
    const safe = JSON.parse(encodedEvent, (field: string, value: unknown) =>
      typeof value === 'string' && !['type', 'status', 'code', 'kind', 'role', 'behavior'].includes(field)
        ? value.replaceAll(key, '[redacted]')
        : value) as AgentEvent;
    this.deps.emit(safe);
  };

  private reportError(code: AgentErrorCode, message: string): void {
    if (this.turn !== undefined) {
      if (this.turn.errorReported) return;
      this.turn.errorReported = true;
    }
    this.emit({ type: 'error', villagerId: this.villagerId, code, message });
  }

  private noteSession(sessionId: string): void {
    if (sessionId === this.sessionId && this.announced) return;
    this.sessionId = sessionId;
    this.announced = true;
    this.emit({ type: 'session', villagerId: this.villagerId, sessionId });
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function textOf(content: readonly unknown[]): string {
  return content
    .map((b) => asRecord(b))
    .filter((b) => b['type'] === 'text' && typeof b['text'] === 'string')
    .map((b) => b['text'] as string)
    .join('');
}

/** First meaningful line of a thinking summary, without markdown emphasis, for a speech bubble. */
function headline(thinking: string): string {
  const line = thinking
    .split(/\r?\n/)
    .map((l) => l.replace(/[*_#`>]/g, '').trim())
    .find((l) => l !== '');
  if (line === undefined) return '';
  return line.length > 100 ? `${line.slice(0, 99)}…` : line;
}

export function looksLikeAuthFailure(text: string): boolean {
  return /invalid (x-)?api.?key|authentication|unauthori[sz]ed|\b401\b|not logged in|api key.*(invalid|not valid)/i.test(text);
}

function withStderr(message: string, tail: readonly string[]): string {
  return tail.length === 0 ? message : `${message}\n${tail.slice(-5).join('\n')}`;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
