import { NO_USAGE, type TokenUsage } from '../plan.js';
import { portableSchema } from '../schema/json-schema-check.js';
import type { DirectorModel, PlanFailureKind, PlanRequest, PlanResult } from './director-model.js';
import { planWithOneRetry, type SendResult } from './validated-reply.js';

/**
 * How to turn a thinking model's reasoning off for this job. A plan is a few hundred tokens of
 * JSON; letting a 4B model think first multiplies latency and has made some servers ignore the
 * schema. Each server spells the switch differently:
 *
 * - `reasoning_effort`: sends `reasoning_effort: "none"` — Ollama's OpenAI-compatible endpoint.
 * - `chat_template_kwargs`: sends `chat_template_kwargs: { enable_thinking: false }` — llama.cpp's
 *   server (and vLLM) with Qwen-style templates.
 * - `no_think_tag`: appends `/no_think` to the user turn — Qwen3's soft switch, which works on any
 *   server, including LM Studio.
 * - `none`: sends nothing — for models without a thinking mode (phi4-mini, granite).
 */
export type ThinkingOff = 'reasoning_effort' | 'chat_template_kwargs' | 'no_think_tag' | 'none';

/** Starting points for common servers on this machine. Point `baseUrl` at another host to use it over the network. */
export const LOCAL_PRESETS = {
  ollama: { baseUrl: 'http://localhost:11434/v1', thinkingOff: 'reasoning_effort' },
  llamaCpp: { baseUrl: 'http://localhost:8080/v1', thinkingOff: 'chat_template_kwargs' },
  lmStudio: { baseUrl: 'http://localhost:1234/v1', thinkingOff: 'no_think_tag' },
} as const satisfies Record<string, { baseUrl: string; thinkingOff: ThinkingOff }>;

/** The slice of `fetch` used here, so tests pass a fake and nothing depends on DOM types. */
export type FetchLike = (
  url: string,
  init: { readonly method: string; readonly headers: Record<string, string>; readonly body: string; readonly signal?: AbortSignal },
) => Promise<{ readonly ok: boolean; readonly status: number; json(): Promise<unknown>; text(): Promise<string> }>;

export interface OpenAiCompatibleOptions {
  /** e.g. `http://localhost:11434/v1`; `/chat/completions` is appended. */
  readonly baseUrl: string;
  /** e.g. `qwen3.5:4b`. */
  readonly model: string;
  readonly thinkingOff?: ThinkingOff;
  /** Uses OpenAI’s hosted API and keeps provider errors private. */
  readonly openAi?: boolean;
  readonly maxTokens?: number;
  /** Low temperature keeps small models on the instructions. */
  readonly temperature?: number;
  /** Local models load on first use; give them a while. */
  readonly timeoutMs?: number;
  /** Only for servers that want one (a remote proxy); local servers do not. */
  readonly getApiKey?: () => string | undefined | Promise<string | undefined>;
  readonly fetch?: FetchLike;
}

/**
 * Plans with any server that speaks the OpenAI chat-completions API with JSON-schema response
 * formats: Ollama, llama.cpp's server or LM Studio, here or on another machine. Every reply is
 * checked against the full schema and retried once when it fails, because small models produce
 * well-formed but wrong answers.
 */
export class OpenAiCompatibleDirectorModel implements DirectorModel {
  readonly label: string;
  readonly priceKey: string;
  private readonly options: OpenAiCompatibleOptions;

  constructor(options: OpenAiCompatibleOptions) {
    this.options = options;
    this.label = options.openAi ? options.model : `local ${options.model}`;
    this.priceKey = options.openAi ? `openai:${options.model}` : 'local';
  }

  get url(): string {
    return `${this.options.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  }

  async plan(request: PlanRequest): Promise<PlanResult> {
    return planWithOneRetry(request, (userText) => this.send(request, userText));
  }

  /** The exact request body; exposed for tests and for showing the user what is sent. */
  buildBody(request: PlanRequest, userText: string): Record<string, unknown> {
    const off = this.options.thinkingOff ?? 'none';
    // OpenAI's strict schema requires every property to be required. A village task's target
    // can be omitted, so request JSON and use the same full validation after the reply.
    const responseFormat = this.options.openAi
      ? { type: 'json_object' }
      : { type: 'json_schema', json_schema: { name: 'director_plan', strict: true, schema: portableSchema(request.schema) } };
    const body: Record<string, unknown> = {
      model: this.options.model,
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: off === 'no_think_tag' ? `${userText}\n/no_think` : userText },
      ],
      response_format: responseFormat,
      ...(this.options.openAi ? { store: false } : {
        max_tokens: this.options.maxTokens ?? 1024,
        temperature: this.options.temperature ?? 0.2,
      }),
      stream: false,
    };
    if (off === 'reasoning_effort') body['reasoning_effort'] = 'none';
    if (off === 'chat_template_kwargs') body['chat_template_kwargs'] = { enable_thinking: false };
    return body;
  }

  private async send(request: PlanRequest, userText: string): Promise<SendResult> {
    const fetchFn = this.options.fetch ?? (globalThis.fetch as unknown as FetchLike);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    const key = (await Promise.resolve().then(() => this.options.getApiKey?.()).catch(() => undefined))?.trim();
    if (this.options.openAi && !key) return fail('no_key', 'No OpenAI API key is stored. Add one in Town hall Settings.');
    if (key !== undefined && key !== '') headers['authorization'] = `Bearer ${key}`;
    let response: Awaited<ReturnType<FetchLike>>;
    try {
      response = await fetchFn(this.url, {
        method: 'POST',
        ...(this.options.openAi ? { redirect: 'error' } : {}),
        headers,
        body: JSON.stringify(this.buildBody(request, userText)),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 120_000),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      if (this.options.openAi) return fail('network', timedOut ? 'OpenAI did not answer in time.' : 'Could not reach OpenAI.');
      return fail('network', timedOut ? `The local model at ${this.options.baseUrl} did not answer in time.` : `Could not reach the local model at ${this.options.baseUrl}. Is the server running?`);
    }
    if (!response.ok) {
      if (this.options.openAi) {
        if (response.status === 401 || response.status === 403) return fail('auth', 'OpenAI rejected the API key.');
        if (response.status === 404) return fail('not_found', 'OpenAI could not find that model.');
        if (response.status === 429) return fail('rate_limited', 'OpenAI is rate limiting requests or the account is out of quota.');
        return fail('server', 'OpenAI rejected the planning request.');
      }
      const detail = (await response.text().catch(() => '')).slice(0, 200);
      return fail(...httpFailure(response.status, this.options.model, this.options.baseUrl, detail));
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return fail('server', this.options.openAi ? 'OpenAI sent an unreadable reply.' : 'The local server sent a reply that is not JSON.');
    }
    const choice = readChoice(payload);
    const usage = readUsage(payload);
    if (choice === null) return { ok: false, kind: 'server', message: this.options.openAi ? 'OpenAI sent no plan.' : 'The local server sent no choices.', usage };
    if (choice.refusal !== null) return { ok: false, kind: 'refusal', message: this.options.openAi ? 'OpenAI declined to plan.' : `The local model declined: ${choice.refusal}`, usage };
    if (choice.finishReason === 'length') return { ok: false, kind: 'max_tokens', message: 'The local model ran out of tokens before finishing the plan. Raise maxTokens or turn thinking off.', usage };
    return { ok: true, text: key && this.options.openAi ? choice.content.replaceAll(JSON.stringify(key).slice(1, -1), '[redacted]') : choice.content, usage };
  }
}

function fail(kind: PlanFailureKind, message: string): SendResult {
  return { ok: false, kind, message, usage: NO_USAGE };
}

function httpFailure(status: number, model: string, baseUrl: string, detail: string): [PlanFailureKind, string] {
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
  // OpenAI-style prompt_tokens includes cached ones; keep the meter's fields disjoint like Claude's.
  return { inputTokens: Math.max(0, num(u['prompt_tokens']) - cached), outputTokens: num(u['completion_tokens']), cacheReadTokens: cached, cacheWriteTokens: 0 };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
