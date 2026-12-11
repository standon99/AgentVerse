import type { CanUseTool, Options, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentErrorCode, AgentEvent, AgentLibraryAccess, PermissionDecision, PermissionRequestId, TurnResult, VillagerId, VillagerProfile } from '@agentverse/protocol';
import type { PermissionBroker } from '../permission-broker.js';
import type { AgentSession, OpenSessionParams } from '../provider.js';
import { AsyncQueue } from './async-queue.js';
import { errorText, looksLikeAuthFailure, withStderr } from './claude-errors.js';
import { ClaudeMessages } from './claude-messages.js';
import type { QueryFunction, QueryHandle } from './claude-provider.js';
import { buildQueryOptions } from './claude-query-options.js';
import { isLibraryTool } from './library-tools.js';

/** Carries profile and host ports into a resumable conversation. */
export interface ClaudeSessionDeps {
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
  readonly onProcessIdle: OpenSessionParams['onProcessIdle'];
  readonly processIds: Set<number> | undefined;
}

/** Keeps one turn's text, result and helper state tied to its process. */
export interface TurnState {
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

/** Keeps process-scoped work and cost state together across turns. */
export interface LiveProcess {
  readonly handle: QueryHandle;
  readonly input: AsyncQueue<SDKUserMessage>;
  readonly apiKey: string;
  tasks: Map<string, string | undefined>;
  readonly helpers: Set<string>;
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
export class ClaudeSession implements AgentSession {
  private process: LiveProcess | undefined;
  private pendingPermissions = 0;
  private starting = false;
  private readonly messages: ClaudeMessages;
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
    this.messages = new ClaudeMessages({
      villagerId: this.villagerId,
      permissions: deps.permissions,
      emit: this.emit,
      emitActivity: deps.emit,
      noteSession: (id) => this.noteSession(id),
      reportIdleness: () => this.reportIdleness(),
      reportError: (code, message) => this.reportError(code, message),
      finishTurn: (result) => this.finishTurn(result),
    });
  }

  async runTurn(prompt: string): Promise<void> {
    this.starting = true;
    this.deps.onProcessIdle?.(undefined);
    const emit = this.emit;
    emit({ type: 'turn-started', villagerId: this.villagerId });

    let apiKey: string | undefined;
    try {
      apiKey = await this.deps.getApiKey();
    } catch {
      apiKey = undefined;
    }
    this.starting = false;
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
    const handle = this.deps.query({ prompt: input, options: buildQueryOptions(this.deps, apiKey, libraryOn, this.sessionId, this.recordStderr, this.canUseTool) });
    const live: LiveProcess = {
      handle,
      input,
      apiKey,
      tasks: new Map(),
      helpers: new Set(),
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
    this.deps.onProcessIdle?.(undefined);
    live.input.end();
    try {
      live.handle.close();
    } catch {
      // Already closed.
    }
    await live.pump;
  }

  private readonly recordStderr = (data: string): void => {
    this.stderrTail.push(...data.split(/\r?\n/).filter((line) => line.trim() !== ''));
    if (this.stderrTail.length > STDERR_LINES) this.stderrTail.splice(0, this.stderrTail.length - STDERR_LINES);
  };

  private canStopIdle(live: LiveProcess): boolean {
    return this.process === live && !this.starting && this.turn === undefined &&
      this.pendingPermissions === 0 && live.tasks.size === 0 && live.helpers.size === 0;
  }

  private reportIdleness(): void {
    const live = this.process;
    if (live === undefined || !this.canStopIdle(live)) {
      this.deps.onProcessIdle?.(undefined);
      return;
    }
    this.deps.onProcessIdle?.(() => {
      if (this.canStopIdle(live)) void this.stopProcess();
    });
  }

  /** Reached for calls our hook marked "ask", or that Claude Code insists on confirming. */
  private readonly canUseTool: CanUseTool = async (toolName, toolInput, options) => {
    if (isLibraryTool(toolName)) return { behavior: 'allow', updatedInput: toolInput };
    this.pendingPermissions++;
    this.reportIdleness();
    try {
      const decision = await this.deps.permissions.authorize(
        { toolName, input: toolInput },
        { forceAsk: true, signal: options.signal },
      );
      if (decision.behavior === 'allow') return { behavior: 'allow', updatedInput: toolInput };
      return { behavior: 'deny', message: decision.message ?? 'The user declined this action.' };
    } finally {
      this.pendingPermissions--;
      this.reportIdleness();
    }
  };

  private async consume(live: LiveProcess): Promise<void> {
    try {
      for await (const message of live.handle) {
        if (this.process !== live) break;
        this.messages.receive(message, live, this.turn?.owner === live ? this.turn : undefined);
      }
    } catch (err) {
      if (this.turn?.owner === live && !this.turn.interrupted) {
        const text = errorText(err);
        this.reportError(looksLikeAuthFailure(text) ? 'auth' : 'provider', withStderr(text, this.stderrTail));
      }
    } finally {
      if (this.process === live) {
        this.process = undefined;
        this.deps.onProcessIdle?.(undefined);
      }
      live.input.end();
      if (this.turn?.owner === live) {
        const interrupted = this.turn.interrupted;
        const errorMessage = withStderr('Claude Code stopped before the turn finished.', this.stderrTail);
        if (!interrupted && !this.turn.errorReported) this.reportError('provider', errorMessage);
        this.finishTurn(interrupted ? { status: 'interrupted' } : { status: 'failed', errorMessage });
      }
    }
  }

  private finishTurn(result: TurnResult): void {
    const turn = this.turn;
    if (turn === undefined) return;
    this.turn = undefined;
    // Helpers end with their turn, however it ended; a backgrounded one is no longer followed.
    for (const id of [...turn.subagents.keys()]) this.messages.finishSubagent(turn, id);
    this.emit({ type: 'turn-finished', villagerId: this.villagerId, result });
    this.reportIdleness();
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
