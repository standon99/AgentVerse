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
import type { Message, MessageStreamParams } from '@anthropic-ai/sdk/resources/messages/messages';
import { NO_USAGE, portableSchema, type TokenUsage } from '@agentverse/director';
import type { ArtFailureKind, TextModel, TextReply, TextRequest } from './text-model.js';

/**
 * Picture quality matters more than cost when a user asks for a castle, so drawing defaults to the
 * strongest generally available model. The id is a setting; exact id, never date-suffixed.
 */
export const DEFAULT_ART_MODEL = claudeModelIds.opus;

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** The part of the SDK client used here, so tests pass a fake. Streaming, because a large canvas is a long reply. */
export interface StreamingMessagesClient {
  readonly messages: { stream(params: MessageStreamParams): { finalMessage(): Promise<Message> } };
}

export interface AnthropicTextModelOptions {
  /**
   * Supplied by the host (the app's settings store). Called before every request, so a key the
   * user changes takes effect at once. Returning nothing fails with `no_key` without touching the
   * network.
   */
  readonly getApiKey: () => string | undefined | Promise<string | undefined>;
  readonly model?: string;
  /**
   * Thinking is always on for Claude Opus 5.5 (nothing is sent for it); effort bounds how much it
   * thinks. `medium`, the model's default, is a fair trade for a picture: it plans the shape and
   * the shading before writing rows, without spending the budget of `high`.
   */
  readonly effort?: Effort;
  /** Builds the client for a key. Defaults to the official SDK client, which retries on its own. */
  readonly createClient?: (apiKey: string) => StreamingMessagesClient;
}

/**
 * Asks Claude for a reply through the official SDK. The stable system text goes first with a cache
 * breakpoint, so a second piece in the same session reads the palette, conventions and worked
 * examples from the prompt cache. The reply is structured output (`output_config.format`): no
 * assistant prefill and no forced tool choice, which this model rejects.
 */
export class AnthropicTextModel implements TextModel {
  readonly label: string;
  readonly priceKey: string;
  private readonly options: AnthropicTextModelOptions;
  private readonly model: string;
  private client: { key: string; client: StreamingMessagesClient } | null = null;

  constructor(options: AnthropicTextModelOptions) {
    this.options = options;
    this.model = options.model ?? DEFAULT_ART_MODEL;
    this.label = this.model;
    this.priceKey = this.model;
  }

  /** The exact request body; exposed for tests and for showing the user what is sent. */
  buildRequest(request: TextRequest): MessageStreamParams {
    return {
      model: this.model,
      max_tokens: request.maxOutputTokens,
      system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
      messages: request.messages.map((m) => ({ role: m.role, content: m.content })),
      output_config: {
        effort: this.options.effort ?? 'medium',
        format: { type: 'json_schema', schema: portableSchema(request.schema) as { [key: string]: unknown } },
      },
    };
  }

  async complete(request: TextRequest): Promise<TextReply> {
    let key: string | undefined;
    try {
      key = (await this.options.getApiKey())?.trim();
    } catch {
      key = undefined;
    }
    if (key === undefined || key === '') {
      return { ok: false, kind: 'no_key', message: 'No Claude API key is set. Add one in settings, or draw with the built-in artist (no key needed) or a local model.', usage: NO_USAGE };
    }
    let message: Message;
    try {
      message = await this.clientFor(key).messages.stream(this.buildRequest(request)).finalMessage();
    } catch (error) {
      const { kind, message: text } = describeArtError(error, this.model);
      return { ok: false, kind, message: text, usage: NO_USAGE };
    }
    const usage = readUsage(message);
    // Content is only meaningful once the stop reason says the model finished normally.
    switch (message.stop_reason) {
      case 'end_turn':
      case 'stop_sequence':
        break;
      case 'refusal': {
        const why = message.stop_details?.explanation ?? message.stop_details?.category ?? 'no reason given';
        return { ok: false, kind: 'refusal', message: `Claude declined to draw this (${why}). Try describing it differently.`, usage };
      }
      case 'max_tokens':
        return { ok: false, kind: 'max_tokens', message: 'The drawing was cut off at the token limit before it was finished. Try a smaller footprint or a lower effort setting.', usage };
      default:
        return { ok: false, kind: 'unknown', message: `Claude stopped unexpectedly (${message.stop_reason ?? 'no stop reason'}).`, usage };
    }
    const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    return { ok: true, text, usage };
  }

  private clientFor(key: string): StreamingMessagesClient {
    if (this.client?.key !== key) {
      const create = this.options.createClient ?? ((apiKey: string): StreamingMessagesClient => new Anthropic({ apiKey }));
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
export function describeArtError(error: unknown, model: string): { kind: ArtFailureKind; message: string } {
  if (error instanceof AuthenticationError) return { kind: 'auth', message: 'The Claude API key was rejected. Check it in settings.' };
  if (error instanceof PermissionDeniedError) return { kind: 'auth', message: 'This API key is not allowed to use that model.' };
  if (error instanceof NotFoundError) return { kind: 'not_found', message: `The model "${model}" is not available to this API key. Check the drawing model in settings.` };
  if (error instanceof RateLimitError) return { kind: 'rate_limited', message: 'The Claude API is rate limiting this key (or a spend cap was reached). Try again in a minute.' };
  if (error instanceof BadRequestError) return { kind: 'bad_request', message: `The Claude API rejected the request: ${error.apiMessage ?? error.message}` };
  if (error instanceof OverloadedError) return { kind: 'server', message: 'The Claude API is overloaded right now. Try again shortly.' };
  if (error instanceof InternalServerError) return { kind: 'server', message: `The Claude API had a server error (${error.status}). Try again shortly.` };
  if (error instanceof APIConnectionTimeoutError) return { kind: 'network', message: 'The request to the Claude API timed out.' };
  if (error instanceof APIConnectionError) return { kind: 'network', message: 'Could not reach the Claude API. Check the internet connection.' };
  if (error instanceof APIError) return { kind: 'unknown', message: `The Claude API returned an error (${String(error.status)}): ${error.apiMessage ?? error.message}` };
  if (error instanceof CredentialsError) return { kind: 'no_key', message: 'No usable Claude credentials. Add an API key in settings.' };
  return { kind: 'unknown', message: `Unexpected error while calling Claude: ${error instanceof Error ? error.message : String(error)}` };
}
