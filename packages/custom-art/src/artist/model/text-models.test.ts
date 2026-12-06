import { describe, expect, it } from 'vitest';
import { APIConnectionError, AuthenticationError, BadRequestError, NotFoundError, OverloadedError, RateLimitError } from '@anthropic-ai/sdk';
import type { Message, MessageStreamParams } from '@anthropic-ai/sdk/resources/messages/messages';
import type { FetchLike } from '@agent-village/director';
import { AnthropicTextModel, DEFAULT_ART_MODEL, type StreamingMessagesClient } from './anthropic-text-model.js';
import { OpenAiCompatibleTextModel } from './openai-text-model.js';
import { artReplySchema } from './prompt.js';
import type { TextRequest } from './text-model.js';

const request: TextRequest = {
  system: 'You draw pixel art.',
  messages: [
    { role: 'user', content: 'Draw a flag.' },
    { role: 'assistant', content: '{"rows":[]}' },
    { role: 'user', content: 'That drawing has problems.' },
  ],
  schema: artReplySchema(32, 64),
  schemaName: 'pixel_art_piece',
  maxOutputTokens: 20_000,
};

/** Stands in for the SDK client: records what is streamed and answers from a script. No network. */
class FakeClient implements StreamingMessagesClient {
  readonly sent: MessageStreamParams[] = [];
  private readonly replies: (Message | Error)[];
  readonly messages = {
    stream: (params: MessageStreamParams): { finalMessage(): Promise<Message> } => {
      this.sent.push(params);
      const next = this.replies.shift();
      return { finalMessage: () => (next === undefined ? Promise.reject(new Error('no scripted reply')) : next instanceof Error ? Promise.reject(next) : Promise.resolve(next)) };
    },
  };

  constructor(replies: (Message | Error)[]) {
    this.replies = replies;
  }
}

function reply(text: string, stop: Message['stop_reason'] = 'end_turn', extra: Partial<Message> = {}): Message {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: DEFAULT_ART_MODEL,
    content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text, citations: null }],
    stop_reason: stop,
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 700, output_tokens: 4_000, cache_read_input_tokens: 7_100, cache_creation_input_tokens: 0 },
    ...extra,
  } as unknown as Message;
}

function claude(client: FakeClient, key = 'test-key-not-real'): AnthropicTextModel {
  return new AnthropicTextModel({ getApiKey: () => key, createClient: () => client });
}

const headers = new Headers();

describe('AnthropicTextModel', () => {
  it('streams Opus 5.5 with the system cached, the conversation ending on a user turn, and structured output', async () => {
    const client = new FakeClient([reply('{"ok":1}')]);
    const result = await claude(client).complete(request);
    expect(result).toEqual({ ok: true, text: '{"ok":1}', usage: { inputTokens: 700, outputTokens: 4_000, cacheReadTokens: 7_100, cacheWriteTokens: 0 } });
    const sent = client.sent[0];
    expect(sent?.model).toBe('claude-opus-5-5');
    expect(sent?.max_tokens).toBe(20_000);
    expect(sent?.system).toEqual([{ type: 'text', text: 'You draw pixel art.', cache_control: { type: 'ephemeral' } }]);
    expect(sent?.messages.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(sent?.output_config?.effort).toBe('medium');
    expect(sent?.output_config?.format?.type).toBe('json_schema');
    // The portable schema: no bounds or patterns the API does not support; the full schema is enforced on the reply.
    const schema = JSON.stringify(sent?.output_config?.format?.schema);
    expect(schema).not.toMatch(/minItems|maxItems|pattern|minLength|maxLength/);
    expect(schema).toContain('"rows"');
    // Nothing the model rejects: no thinking switch, no sampling parameters, no forced tool choice.
    expect(sent).not.toHaveProperty('thinking');
    expect(sent).not.toHaveProperty('temperature');
    expect(sent).not.toHaveProperty('tool_choice');
  });

  it('uses the model and effort from settings', async () => {
    const client = new FakeClient([reply('{}')]);
    await new AnthropicTextModel({ getApiKey: () => 'k', model: 'claude-sonnet-5-5', effort: 'high', createClient: () => client }).complete(request);
    expect([client.sent[0]?.model, client.sent[0]?.output_config?.effort]).toEqual(['claude-sonnet-5-5', 'high']);
  });

  it('fails with no_key without touching the client when no key is set', async () => {
    const client = new FakeClient([]);
    expect(await new AnthropicTextModel({ getApiKey: () => undefined, createClient: () => client }).complete(request)).toMatchObject({ ok: false, kind: 'no_key' });
    expect(await claude(client, '  ').complete(request)).toMatchObject({ ok: false, kind: 'no_key' });
    const throwing = new AnthropicTextModel({ getApiKey: () => Promise.reject(new Error('vault locked')), createClient: () => client });
    expect(await throwing.complete(request)).toMatchObject({ ok: false, kind: 'no_key' });
    expect(client.sent).toHaveLength(0);
  });

  it('reads the stop reason before the content: refusal and truncation are results, with usage', async () => {
    const refused = await claude(new FakeClient([reply('', 'refusal', { stop_details: { type: 'refusal', category: 'cyber', explanation: null } } as unknown as Partial<Message>)])).complete(request);
    expect(refused).toMatchObject({ ok: false, kind: 'refusal', message: expect.stringContaining('cyber') });
    expect(refused.usage.outputTokens).toBe(4_000);
    expect(await claude(new FakeClient([reply('{"rows":["..', 'max_tokens')])).complete(request)).toMatchObject({ ok: false, kind: 'max_tokens' });
    expect(await claude(new FakeClient([reply('', 'pause_turn')])).complete(request)).toMatchObject({ ok: false, kind: 'unknown' });
  });

  it('maps the SDK errors to kinds with readable messages', async () => {
    const cases: [Error, string][] = [
      [new AuthenticationError(401, undefined, 'invalid x-api-key', headers), 'auth'],
      [new NotFoundError(404, undefined, 'model not found', headers), 'not_found'],
      [new RateLimitError(429, undefined, 'slow down', headers), 'rate_limited'],
      [new BadRequestError(400, undefined, 'bad', headers), 'bad_request'],
      [new OverloadedError(529, undefined, 'overloaded', headers), 'server'],
      [new APIConnectionError({ message: 'offline' }), 'network'],
      [new Error('boom'), 'unknown'],
    ];
    for (const [error, kind] of cases) {
      const result = await claude(new FakeClient([error])).complete(request);
      expect(result, kind).toMatchObject({ ok: false, kind });
      expect(result.ok ? '' : result.message, kind).not.toBe('');
    }
  });
});

type Scripted = { status: number; body: unknown } | Error;

function fakeFetch(replies: Scripted[]): { fetch: FetchLike; sent: { url: string; body: Record<string, unknown> }[] } {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const fetch: FetchLike = (url, init) => {
    sent.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
    const next = replies.shift();
    if (next === undefined || next instanceof Error) return Promise.reject(next ?? new Error('no reply'));
    return Promise.resolve({ ok: next.status < 400, status: next.status, json: () => Promise.resolve(next.body), text: () => Promise.resolve(JSON.stringify(next.body)) });
  };
  return { fetch, sent };
}

const choice = (content: string, finish = 'stop', refusal: string | null = null): unknown => ({
  choices: [{ message: { content, refusal }, finish_reason: finish }],
  usage: { prompt_tokens: 8_000, completion_tokens: 2_500, prompt_tokens_details: { cached_tokens: 6_000 } },
});

describe('OpenAiCompatibleTextModel', () => {
  it('posts the system and the conversation with a strict JSON-schema response format', async () => {
    const f = fakeFetch([{ status: 200, body: choice('{"rows":[]}') }]);
    const model = new OpenAiCompatibleTextModel({ baseUrl: 'http://localhost:11434/v1/', model: 'qwen3.5:9b', thinkingOff: 'reasoning_effort', fetch: f.fetch });
    const result = await model.complete(request);
    expect(result).toEqual({ ok: true, text: '{"rows":[]}', usage: { inputTokens: 2_000, outputTokens: 2_500, cacheReadTokens: 6_000, cacheWriteTokens: 0 } });
    expect(model.label).toBe('local qwen3.5:9b');
    expect(f.sent[0]?.url).toBe('http://localhost:11434/v1/chat/completions');
    const body = f.sent[0]?.body ?? {};
    expect((body['messages'] as { role: string }[]).map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(body['response_format']).toMatchObject({ type: 'json_schema', json_schema: { name: 'pixel_art_piece', strict: true } });
    expect(body['max_tokens']).toBe(20_000);
    expect(body['reasoning_effort']).toBe('none');
  });

  it('turns failures into results: refusal, truncation, HTTP errors, an unreachable server', async () => {
    const run = async (reply: Scripted) => new OpenAiCompatibleTextModel({ baseUrl: 'http://localhost:8080/v1', model: 'm', fetch: fakeFetch([reply]).fetch }).complete(request);
    expect(await run({ status: 200, body: choice('', 'stop', 'no thanks') })).toMatchObject({ ok: false, kind: 'refusal' });
    expect(await run({ status: 200, body: choice('{"rows":["..', 'length') })).toMatchObject({ ok: false, kind: 'max_tokens' });
    expect(await run({ status: 404, body: { error: 'model not found' } })).toMatchObject({ ok: false, kind: 'not_found' });
    expect(await run({ status: 500, body: {} })).toMatchObject({ ok: false, kind: 'server' });
    expect(await run({ status: 200, body: { nothing: true } })).toMatchObject({ ok: false, kind: 'server' });
    expect(await run(new Error('ECONNREFUSED'))).toMatchObject({ ok: false, kind: 'network', message: expect.stringContaining('Is the server running?') });
  });
});
