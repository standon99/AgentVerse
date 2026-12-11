import type { SDKMessage, SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentErrorCode, AgentEvent, TurnResult, VillagerId } from '@agentverse/protocol';
import type { PermissionBroker } from '../permission-broker.js';
import { looksLikeAuthFailure } from './claude-errors.js';
import type { LiveProcess, TurnState } from './claude-session.js';
import { libraryActivity } from './library-tools.js';

/** Claude Code's tool for starting a helper agent: `Agent` today, `Task` in older versions. */
const SUBAGENT_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);
const MAX_SUBAGENT_TITLE = 80;

interface MessageDeps {
  readonly villagerId: VillagerId;
  readonly permissions: PermissionBroker;
  readonly emit: (event: AgentEvent) => void;
  readonly emitActivity: (event: AgentEvent) => void;
  readonly noteSession: (id: string) => void;
  readonly reportIdleness: () => void;
  readonly reportError: (code: AgentErrorCode, message: string) => void;
  readonly finishTurn: (result: TurnResult) => void;
}

/** Translates Claude Code's stream into village events and process activity. */
export class ClaudeMessages {
  constructor(private readonly deps: MessageDeps) {}

  /** Routes live SDK messages to the current turn and tracks background work. */
  receive(message: SDKMessage, live: LiveProcess, turn: TurnState | undefined): void {
    if ('session_id' in message && typeof message.session_id === 'string' && message.session_id !== '') {
      this.deps.noteSession(message.session_id);
    }
    switch (message.type) {
      case 'stream_event': {
        if (turn === undefined || message.parent_tool_use_id !== null) return;
        const event = message.event;
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          turn.streamed += event.delta.text;
          this.deps.emit({ type: 'text-delta', villagerId: this.deps.villagerId, text: event.delta.text });
        }
        return;
      }
      case 'assistant': {
        if (message.error !== undefined) {
          const text = textOf(message.message.content) || message.error;
          if (message.error === 'authentication_failed') this.deps.reportError('auth', text);
          else if (message.error !== 'max_output_tokens') this.deps.reportError('provider', text);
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
        if (message.subtype === 'task_started') {
          live.tasks.set(message.task_id, message.tool_use_id);
        }
        if (message.subtype === 'task_notification') {
          const toolUseId = message.tool_use_id ?? live.tasks.get(message.task_id);
          live.tasks.delete(message.task_id);
          if (toolUseId !== undefined) live.helpers.delete(toolUseId);
        }
        if (message.subtype === 'background_tasks_changed') {
          const active = new Map(message.tasks.map(({ task_id }) => [task_id, live.tasks.get(task_id)]));
          for (const [id, toolUseId] of live.tasks) {
            if (!active.has(id) && toolUseId !== undefined) live.helpers.delete(toolUseId);
          }
          live.tasks = active;
        }
        this.deps.reportIdleness();
        const notice = asRecord(message);
        const id = notice['tool_use_id'];
        if (turn !== undefined && notice['subtype'] === 'task_notification' && typeof id === 'string' && turn.subagents.has(id)) {
          this.finishSubagent(turn, id);
        }
        return;
      }
      case 'auth_status': {
        if (message.error !== undefined && message.error !== '') this.deps.reportError('auth', message.error);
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
    const emit = this.deps.emitActivity;
    const texts: string[] = [];
    for (const raw of content) {
      const block = asRecord(raw);
      if (block['type'] === 'thinking' && typeof block['thinking'] === 'string') {
        const line = headline(block['thinking']);
        if (line !== '') emit({ type: 'status', villagerId: this.deps.villagerId, kind: 'thinking', text: line });
      } else if (block['type'] === 'tool_use' && typeof block['name'] === 'string') {
        const judgement = this.deps.permissions.judge({ toolName: block['name'], input: asRecord(block['input']) });
        emit({ type: 'status', villagerId: this.deps.villagerId, kind: 'tool', text: libraryActivity(block['name']) ?? judgement.activity });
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
      emit({ type: 'text-delta', villagerId: this.deps.villagerId, text: text.slice(streamed.length) });
    }
    turn.streamed = '';
    emit({ type: 'message', villagerId: this.deps.villagerId, text });
  }

  /** A helper's own tool calls become its activity lines; its thinking and text stay private to it. */
  private onSubagentContent(turn: TurnState, subagentId: string, content: readonly unknown[]): void {
    for (const raw of content) {
      const block = asRecord(raw);
      if (block['type'] !== 'tool_use' || typeof block['name'] !== 'string') continue;
      const judgement = this.deps.permissions.judge({ toolName: block['name'], input: asRecord(block['input']) });
      this.deps.emit({ type: 'subagent-activity', villagerId: this.deps.villagerId, subagentId, text: judgement.activity });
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
      if (launched) {
        turn.subagents.set(id, true);
      } else {
        turn.owner?.helpers.delete(id);
        this.finishSubagent(turn, id);
      }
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
    turn.owner?.helpers.add(id);
    this.deps.emit({ type: 'subagent-started', villagerId: this.deps.villagerId, subagentId: id, title, ...(type !== undefined ? { subagentType: type } : {}) });
  }

  /** Ends a helper's activity in the village when its turn or tool call ends. */
  finishSubagent(turn: TurnState, subagentId: string): void {
    if (!turn.subagents.delete(subagentId)) return;
    this.deps.emit({ type: 'subagent-finished', villagerId: this.deps.villagerId, subagentId });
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
    if (turn.interrupted) return this.deps.finishTurn({ status: 'interrupted', ...base });
    if (succeeded) return this.deps.finishTurn({ status: 'completed', ...base });

    const errorMessage =
      (result.subtype === 'success' ? result.result : result.errors.join('; ')) || `Claude Code ended the turn: ${result.subtype}`;
    const status = result.subtype === 'success' ? result.api_error_status : undefined;
    const auth = status === 401 || looksLikeAuthFailure(errorMessage);
    this.deps.reportError(auth ? 'auth' : 'provider', errorMessage);
    this.deps.finishTurn({ status: 'failed', errorMessage, ...base });
  }
}

/** Reads optional SDK payload fields without assuming a message shape. */
export function asRecord(value: unknown): Record<string, unknown> {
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

