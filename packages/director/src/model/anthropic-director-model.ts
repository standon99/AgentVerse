import { claudeModelIds } from '@agentverse/protocol';
import Anthropic, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  AuthenticationError,
  BadRequestError,
  CredentialsError,
  InternalServerError,
  NotFoundError,
  OverloadedError,
  PermissionDeniedError,
  RateLimitError,
} from '@anthropic-ai/sdk';
import type { Message, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/messages';
import { NO_USAGE, type TokenUsage } from '../plan.js';
import { portableSchema } from '../schema/json-schema-check.js';
import type { DirectorModel, PlanFailureKind, PlanRequest, PlanResult } from './director-model.js';
import { planWithOneRetry, type SendResult } from './validated-reply.js';

/** The owner wants the orchestrator cheap; the id is a setting. Exact id, never date-suffixed. */
export const DEFAULT_CLOUD_MODEL = claudeModelIds.haiku;

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** The part of the SDK client the director uses, so tests can pass a fake. */
export interface MessagesClient {
  readonly messages: { create(params: MessageCreateParamsNonStreaming): Promise<Message> };
}

export interface AnthropicDirectorModelOptions {
  /**
   * Supplied by the host (the app's settings store). Called before every request, so a key the
   * user changes takes effect at once. Returning nothing makes the call fail with `no_key`
   * without touching the network.
   */
  readonly getApiKey: () => string | undefined | Promise<string | undefined>;
  readonly model?: string;
  /** Thinking stays adaptive (nothing is sent for it); effort bounds how much it thinks. */
  readonly effort?: Effort;
  /** Covers adaptive thinking plus a plan of a few hundred tokens. */
  readonly maxTokens?: number;
  /** Builds the client for a key. Defaults to the official SDK client, which retries on its own. */
  readonly createClient?: (apiKey: string) => MessagesClient;
}

/**
 * Plans with Claude through the official SDK. The stable system text goes first with a cache
 * breakpoint, so every call after the first reads it from the prompt cache; the changing context
 * follows as the single user turn. The reply is structured output (`output_config.format`) over
 * the plan schema: no assistant prefill and no forced tool choice.
 */
export class AnthropicDirectorModel implements DirectorModel {
  readonly label: string;
  readonly priceKey: string;
  private readonly options: AnthropicDirectorModelOptions;
  private readonly model: string;
  private client: { key: string; client: MessagesClient } | null = null;

  constructor(options: AnthropicDirectorModelOptions) {
    this.options = options;
    this.model = options.model ?? DEFAULT_CLOUD_MODEL;
    this.label = this.model;
    this.priceKey = this.model;
  }

  async plan(request: PlanRequest): Promise<PlanResult> {
    let key: string | undefined;
    try {
      key = (await this.options.getApiKey())?.trim();
    } catch {
      key = undefined;
    }
    if (key === undefined || key === '') {
      return { ok: false, kind: 'no_key', message: 'No Claude API key is set. Add one in Town hall Settings, or switch the director to the local or scripted model.', usage: NO_USAGE, calls: 0 };
    }
    const client = this.clientFor(key);
    return planWithOneRetry(request, (userText) => this.send(client, request, userText, key));
  }

  /** The exact request body; exposed for tests and for showing the user what is sent. */
  buildRequest(request: PlanRequest, userText: string): MessageCreateParamsNonStreaming {
    return {
      model: this.model,
      max_tokens: this.options.maxTokens ?? 4096,
      system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: userText }],
      output_config: {
        effort: this.options.effort ?? 'low',
        format: { type: 'json_schema', schema: portableSchema(request.schema) as { [key: string]: unknown } },
      },
    };
  }

  private async send(client: MessagesClient, request: PlanRequest, userText: string, key: string): Promise<SendResult> {
    let message: Message;
    try {
      message = await client.messages.create(this.buildRequest(request, userText));
    } catch (error) {
      const { kind, message: text } = describeError(error, this.model);
      return { ok: false, kind, message: text.replaceAll(key, '[redacted]'), usage: NO_USAGE };
    }
    const usage = readUsage(message);
    // Content is only meaningful once the stop reason says the model finished normally.
    switch (message.stop_reason) {
      case 'end_turn':
      case 'stop_sequence':
        break;
      case 'refusal': {
        const why = message.stop_details?.explanation ?? message.stop_details?.category ?? 'no reason given';
        return { ok: false, kind: 'refusal', message: `Claude declined to plan this (${why.replaceAll(key, '[redacted]')}). Try rewording the instruction or theme.`, usage };
      }
      case 'max_tokens':
        return { ok: false, kind: 'max_tokens', message: 'The plan was cut off at the token limit before it was complete. Raise maxTokens or lower the effort setting.', usage };
      default:
        return { ok: false, kind: 'unknown', message: `Claude stopped unexpectedly (${message.stop_reason ?? 'no stop reason'}).`, usage };
    }
    const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    return { ok: true, text: text.replaceAll(JSON.stringify(key).slice(1, -1), '[redacted]'), usage };
  }

  private clientFor(key: string): MessagesClient {
    if (this.client?.key !== key) {
      const create = this.options.createClient ?? ((apiKey: string): MessagesClient => new Anthropic({ apiKey }));
      this.client = { key, client: create(key) };
    }
    return this.client.client;
  }
}

function readUsage(m: Message): TokenUsage {
  return {
    inputTokens: m.usage.input_tokens,
    outputTokens: m.usage.output_tokens,
    cacheReadTokens: m.usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: m.usage.cache_creation_input_tokens ?? 0,
  };
}

/** Maps the SDK's typed errors, most specific first, to a kind and a sentence for the user. */
export function describeError(error: unknown, model: string): { kind: PlanFailureKind; message: string } {
  if (error instanceof AuthenticationError) return { kind: 'auth', message: 'The Claude API key was rejected. Check it in settings.' };
  if (error instanceof PermissionDeniedError) return { kind: 'auth', message: 'This API key is not allowed to use that model or feature.' };
  if (error instanceof NotFoundError) return { kind: 'not_found', message: `The model "${model}" is not available to this API key. Check the model id in settings.` };
  if (error instanceof RateLimitError) return { kind: 'rate_limited', message: 'The Claude API is rate limiting this key (or a spend cap was reached). The director will try again later.' };
  if (error instanceof BadRequestError) return { kind: 'bad_request', message: `The Claude API rejected the request: ${error.apiMessage ?? error.message}` };
  if (error instanceof OverloadedError) return { kind: 'server', message: 'The Claude API is overloaded right now. The director will try again later.' };
  if (error instanceof InternalServerError) return { kind: 'server', message: `The Claude API had a server error (${error.status}). The director will try again later.` };
  if (error instanceof APIConnectionTimeoutError) return { kind: 'network', message: 'The request to the Claude API timed out.' };
  if (error instanceof APIConnectionError) return { kind: 'network', message: 'Could not reach the Claude API. Check the internet connection.' };
  if (error instanceof APIError) return { kind: 'unknown', message: `The Claude API returned an error (${String(error.status)}): ${error.apiMessage ?? error.message}` };
  if (error instanceof CredentialsError) return { kind: 'no_key', message: 'No usable Claude credentials. Add an API key in settings.' };
  return { kind: 'unknown', message: `Unexpected error while calling Claude: ${error instanceof Error ? error.message : String(error)}` };
}
