import { NO_USAGE, portableSchema, type FetchLike, type ThinkingOff, type TokenUsage } from '@agent-village/director';
import type { ArtFailureKind, TextModel, TextReply, TextRequest } from './text-model.js';

export interface OpenAiCompatibleTextOptions {
  /** e.g. `http://localhost:11434/v1` (Ollama); `/chat/completions` is appended. The director's `LOCAL_PRESETS` list common servers. */
  readonly baseUrl: string;
  /** e.g. `qwen3.5:9b`. */
  readonly model: string;
  /**
   * How to turn a thinking model's reasoning off (see the director's `ThinkingOff`). Default
   * `none`: for drawing, a local model that thinks may do better, at the cost of minutes.
   */
  readonly thinkingOff?: ThinkingOff;
  /** A little randomness gives varied pictures; much more breaks the rows apart. */
  readonly temperature?: number;
  /** Local models load on first use and a large canvas is a long reply; give them a while. */
  readonly timeoutMs?: number;
  /** Only for servers that want one (a remote proxy); local servers do not. */
  readonly getApiKey?: () => string | undefined | Promise<string | undefined>;
  readonly fetch?: FetchLike;
}

/**
 * Asks any server that speaks the OpenAI chat-completions API with JSON-schema response formats:
 * Ollama, llama.cpp's server or LM Studio, here or on another machine.
 */
export class OpenAiCompatibleTextModel implements TextModel {
  readonly label: string;
  readonly priceKey = 'local';
  private readonly options: OpenAiCompatibleTextOptions;

  constructor(options: OpenAiCompatibleTextOptions) {
    this.options = options;
    this.label = `local ${options.model}`;
  }

  get url(): string {
    return `${this.options.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  }

  /** The exact request body; exposed for tests and for showing the user what is sent. */
  buildBody(request: TextRequest): Record<string, unknown> {
    const off = this.options.thinkingOff ?? 'none';
    const messages: { role: string; content: string }[] = [{ role: 'system', content: request.system }];
    request.messages.forEach((m, i) => {
      const last = i === request.messages.length - 1;
      messages.push({ role: m.role, content: last && off === 'no_think_tag' ? `${m.content}\n/no_think` : m.content });
    });
    const body: Record<string, unknown> = {
      model: this.options.model,
      messages,
      response_format: { type: 'json_schema', json_schema: { name: request.schemaName, strict: true, schema: portableSchema(request.schema) } },
      max_tokens: request.maxOutputTokens,
      temperature: this.options.temperature ?? 0.4,
      stream: false,
    };
    if (off === 'reasoning_effort') body['reasoning_effort'] = 'none';
    if (off === 'chat_template_kwargs') body['chat_template_kwargs'] = { enable_thinking: false };
    return body;
  }

  async complete(request: TextRequest): Promise<TextReply> {
    const fetchFn = this.options.fetch ?? (globalThis.fetch as unknown as FetchLike);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    let key: string | undefined;
    try {
      key = (await this.options.getApiKey?.())?.trim();
    } catch {
      key = undefined;
    }
    if (key !== undefined && key !== '') headers['authorization'] = `Bearer ${key}`;
    let response: Awaited<ReturnType<FetchLike>>;
    try {
      response = await fetchFn(this.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(this.buildBody(request)),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 600_000),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      return fail('network', timedOut ? `The local model at ${this.options.baseUrl} did not finish in time.` : `Could not reach the local model at ${this.options.baseUrl}. Is the server running?`);
    }
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 200);
      return fail(...httpFailure(response.status, this.options.model, this.options.baseUrl, detail));
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return fail('server', 'The local server sent a reply that is not JSON.');
    }
    const choice = readChoice(payload);
    const usage = readUsage(payload);
    if (choice === null) return { ok: false, kind: 'server', message: 'The local server sent no choices.', usage };
    if (choice.refusal !== null) return { ok: false, kind: 'refusal', message: `The local model declined: ${choice.refusal}`, usage };
    if (choice.finishReason === 'length') return { ok: false, kind: 'max_tokens', message: 'The local model ran out of tokens before finishing the drawing. Try a smaller footprint, or turn thinking off.', usage };
    return { ok: true, text: choice.content, usage };
  }
}

function fail(kind: ArtFailureKind, message: string): TextReply {
  return { ok: false, kind, message, usage: NO_USAGE };
}

function httpFailure(status: number, model: string, baseUrl: string, detail: string): [ArtFailureKind, string] {
  const tail = detail === '' ? '' : ` (${detail})`;
  if (status === 401 || status === 403) return ['auth', `The server at ${baseUrl} refused the request${tail}.`];
  if (status === 404) return ['not_found', `No model "${model}" at ${baseUrl}. Pull or load it first, and check the base URL${tail}.`];
  if (status === 429) return ['rate_limited', `The server at ${baseUrl} is busy${tail}.`];
  if (status >= 500) return ['server', `The server at ${baseUrl} failed (${status})${tail}.`];
  return ['bad_request', `The server at ${baseUrl} rejected the request (${status})${tail}.`];
}

function readChoice(payload: unknown): { content: string; finishReason: string | null; refusal: string | null } | null {
  if (!isRecord(payload) || !Array.isArray(payload['choices'])) return null;
  const first: unknown = payload['choices'][0];
  if (!isRecord(first) || !isRecord(first['message'])) return null;
  const msg = first['message'];
  return {
    content: typeof msg['content'] === 'string' ? msg['content'] : '',
    finishReason: typeof first['finish_reason'] === 'string' ? first['finish_reason'] : null,
    refusal: typeof msg['refusal'] === 'string' && msg['refusal'] !== '' ? msg['refusal'] : null,
  };
}

function readUsage(payload: unknown): TokenUsage {
  const u = isRecord(payload) && isRecord(payload['usage']) ? payload['usage'] : {};
  const details = isRecord(u['prompt_tokens_details']) ? u['prompt_tokens_details'] : {};
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const cached = num(details['cached_tokens']);
  return { inputTokens: Math.max(0, num(u['prompt_tokens']) - cached), outputTokens: num(u['completion_tokens']), cacheReadTokens: cached, cacheWriteTokens: 0 };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
