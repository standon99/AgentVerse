import { randomUUID } from 'node:crypto';
import { withoutLibraryBlock, type TurnResult, type VillagerId } from '@agentverse/protocol';
import type { AgentProvider, AgentSession, OpenSessionParams } from '../provider.js';
import { chat, chatOpenAi, LocalAuthError, OpenAiChatError, type ChatMessage } from './chat-client.js';
import { asRecord } from './chat-stream.js';

export interface LocalConversationStore {
  load(): Promise<unknown>;
  save(document: unknown): Promise<void>;
}

export interface LocalProviderOptions {
  readonly fetch: typeof fetch;
  readonly storeFor: (villagerId: VillagerId) => LocalConversationStore;
}

/** Options for a GPT villager using the OpenAI API. */
export interface OpenAiProviderOptions extends LocalProviderOptions {
  readonly getApiKey: () => Promise<string | undefined>;
}

interface Exchange {
  readonly prompt: string;
  readonly reply: string;
}

const INTERRUPTED = Symbol('local turn interrupted');

/** Keeping whole exchanges preserves pairs when the oldest messages are dropped. */
export function trimHistory(history: readonly Exchange[]): Exchange[] {
  return history.slice(-20);
}

function readHistory(document: unknown, sessionId: string): Exchange[] {
  const saved = asRecord(document);
  if (saved['sessionId'] !== sessionId || !Array.isArray(saved['history'])) return [];
  return trimHistory(saved['history'].flatMap((entry: unknown) => {
    const { prompt, reply } = asRecord(entry);
    return typeof prompt === 'string' && typeof reply === 'string' ? [{ prompt, reply }] : [];
  }));
}

/** Runs a conversation through a local chat endpoint with only text messages. */
export class LocalAgentProvider implements AgentProvider {
  readonly id = 'local' as const;

  constructor(private readonly options: LocalProviderOptions) {}

  async openSession(params: OpenSessionParams): Promise<AgentSession> {
    const resumeId = params.resumeSessionId;
    const sessionId = resumeId?.startsWith('local-') ? resumeId : `local-${randomUUID()}`;
    return new LocalSession(this.options, params, sessionId);
  }
}

/** Runs GPT villagers with the same text-only sessions as local villagers. */
export class OpenAiAgentProvider implements AgentProvider {
  readonly id = 'openai' as const;

  constructor(private readonly options: OpenAiProviderOptions) {}

  async openSession(params: OpenSessionParams): Promise<AgentSession> {
    const resumeId = params.resumeSessionId;
    const sessionId = resumeId?.startsWith('openai-') ? resumeId : 'openai-' + randomUUID();
    return new LocalSession(this.options, params, sessionId, this.options.getApiKey);
  }
}

class LocalSession implements AgentSession {
  private history: Exchange[] | undefined;
  private active: { readonly controller: AbortController; readonly finished: Promise<void> } | undefined;
  private committing = false;

  constructor(
    private readonly options: LocalProviderOptions,
    private readonly params: OpenSessionParams,
    private readonly sessionId: string,
    private readonly getOpenAiKey?: OpenAiProviderOptions['getApiKey'],
  ) {}

  runTurn(prompt: string): Promise<void> {
    if (this.active) return this.active.finished;
    const controller = new AbortController();
    const finished = Promise.resolve().then(() => this.run(prompt, controller));
    this.active = { controller, finished };
    return finished;
  }

  resolvePermission(): boolean {
    return false;
  }

  async interrupt(): Promise<void> {
    const active = this.active;
    if (!this.committing) active?.controller.abort(INTERRUPTED);
    await active?.finished;
  }

  async close(): Promise<void> {
    await this.interrupt();
  }

  private async run(prompt: string, controller: AbortController): Promise<void> {
    const { profile, emit } = this.params;
    const villagerId = profile.id;
    emit({ type: 'turn-started', villagerId });
    let result: TurnResult;
    try {
      emit({ type: 'session', villagerId, sessionId: this.sessionId });
      emit({ type: 'status', villagerId, kind: 'thinking', text: this.getOpenAiKey ? 'Waiting for OpenAI' : 'Waiting for the local model' });
      const store = this.options.storeFor(villagerId);
      if (this.history === undefined) {
        try {
          this.history = readHistory(await store.load(), this.sessionId);
        } catch {
          throw new Error('Could not load this villager’s conversation. Check that its saved data is readable.');
        }
      }
      const messages: ChatMessage[] = [{
        role: 'system',
        content: `You are ${profile.name}, a villager in a small village who talks with the user. You have no tools or file access here and cannot run commands or start other agents. If asked to do something that requires those abilities, explain the limitation instead of pretending to act.`,
      }];
      for (const exchange of this.history) {
        messages.push({ role: 'user', content: exchange.prompt }, { role: 'assistant', content: exchange.reply });
      }
      messages.push({ role: 'user', content: prompt });
      const { reply, usage } = this.getOpenAiKey
        ? await chatOpenAi(this.options.fetch, this.getOpenAiKey, profile.model, messages, controller)
        : { usage: {}, reply: await chat(
        this.options.fetch, profile.local?.baseUrl.trim() ?? '', profile.model, messages, controller,
        (text) => emit({ type: 'text-delta', villagerId, text }),
      ) };
      if (this.getOpenAiKey) emit({ type: 'text-delta', villagerId, text: reply });
      controller.signal.throwIfAborted();
      // The library block is given afresh each turn, so the saved history keeps only the rest.
      const history = trimHistory([...this.history, { prompt: withoutLibraryBlock(prompt), reply }]);
      // Once the full reply is received, finish saving the pair atomically.
      this.committing = true;
      try {
        await store.save({ sessionId: this.sessionId, history });
      } catch {
        throw new Error('Could not save this villager’s conversation. Check that its saved data is writable.');
      }
      this.history = history;
      emit({ type: 'message', villagerId, text: reply });
      result = { status: 'completed', ...usage };
    } catch (error) {
      if (controller.signal.reason === INTERRUPTED) {
        result = { status: 'interrupted' };
      } else {
        const message = error instanceof Error ? error.message : String(error);
        emit({ type: 'error', villagerId, code: error instanceof OpenAiChatError ? error.code : error instanceof LocalAuthError ? 'auth' : 'provider', message });
        result = { status: 'failed', errorMessage: message };
      }
    }
    this.committing = false;
    this.active = undefined;
    emit({ type: 'turn-finished', villagerId, result });
  }
}
