import { describe, expect, it } from 'vitest';
import { APIConnectionError, AuthenticationError, BadRequestError, NotFoundError, OverloadedError, RateLimitError } from '@anthropic-ai/sdk';
import type { Message, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/messages';
import { AnthropicDirectorModel, DEFAULT_CLOUD_MODEL, type MessagesClient } from './anthropic-director-model.js';
import { sampleRequest } from './test-request.js';

/** A stand-in for the SDK client: records requests and answers from a script. No network. */
class FakeClient implements MessagesClient {
  readonly sent: MessageCreateParamsNonStreaming[] = [];
  private readonly replies: (Message | Error)[];
  readonly messages = {
    create: (params: MessageCreateParamsNonStreaming): Promise<Message> => {
      this.sent.push(params);
      const next = this.replies.shift();
      if (next === undefined) return Promise.reject(new Error('no scripted reply'));
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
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
    model: DEFAULT_CLOUD_MODEL,
    content: [{ type: 'text', text, citations: null }],
    stop_reason: stop,
    stop_sequence: null,
    stop_details: null,
    usage: { input_tokens: 900, output_tokens: 120, cache_read_input_tokens: 1100, cache_creation_input_tokens: 0 },
    ...extra,
  } as unknown as Message;
}

const headers = new Headers();
const { request, villager } = sampleRequest();
const goodPlan = JSON.stringify({ intents: [{ villager, action: 'chop_tree', target: { landmark: 'forest_2' } }], placements: [], note: 'Chopping in forest_2.', completed: [] });

function model(client: FakeClient, key: string | undefined = 'test-key-not-real'): AnthropicDirectorModel {
  return new AnthropicDirectorModel({ getApiKey: () => key, createClient: () => client });
}

describe('AnthropicDirectorModel request', () => {
  it('sends the default model, stable system first with a cache breakpoint, the context as the only user turn, and structured output at low effort', async () => {
    const client = new FakeClient([reply(goodPlan)]);
    const result = await model(client).plan(request);
    expect(result).toMatchObject({ ok: true, calls: 1, plan: { note: 'Chopping in forest_2.' } });
    const sent = client.sent[0];
    expect(sent?.model).toBe('claude-haiku-5-5');
    expect(sent?.system).toEqual([{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }]);
    // No prefill: the conversation is one user turn and ends with it.
    expect(sent?.messages).toEqual([{ role: 'user', content: request.context }]);
    expect(sent?.output_config?.effort).toBe('low');
    expect(sent?.output_config?.format?.type).toBe('json_schema');
    const schema = JSON.stringify(sent?.output_config?.format?.schema);
    expect(schema).toContain('"build_dam"');
    expect(schema).not.toContain('"maxItems"');
    // Thinking stays adaptive: nothing is sent for it, and no tool is forced.
    expect(sent).not.toHaveProperty('thinking');
    expect(sent).not.toHaveProperty('tool_choice');
    expect(sent).not.toHaveProperty('tools');
    expect(sent).not.toHaveProperty('temperature');
  });

  it('takes the model id and effort as settings', async () => {
    const client = new FakeClient([reply(goodPlan)]);
    await new AnthropicDirectorModel({ getApiKey: () => 'k', model: 'claude-sonnet-5-5', effort: 'medium', createClient: () => client }).plan(request);
    expect(client.sent[0]?.model).toBe('claude-sonnet-5-5');
    expect(client.sent[0]?.output_config?.effort).toBe('medium');
  });

  it('records usage including cache reads and writes', async () => {
    const client = new FakeClient([reply(goodPlan, 'end_turn', { usage: { input_tokens: 800, output_tokens: 150, cache_read_input_tokens: 1200, cache_creation_input_tokens: 40 } as Message['usage'] })]);
    const result = await model(client).plan(request);
    expect(result.usage).toEqual({ inputTokens: 800, outputTokens: 150, cacheReadTokens: 1200, cacheWriteTokens: 40 });
  });
});

describe('AnthropicDirectorModel failures', () => {
  it('fails with no_key and sends nothing when the host has no key', async () => {
    let created = 0;
    const m = new AnthropicDirectorModel({
      getApiKey: () => '  ',
      createClient: () => {
        created++;
        return new FakeClient([]);
      },
    });
    expect(await m.plan(request)).toMatchObject({ ok: false, kind: 'no_key', calls: 0 });
    expect(created).toBe(0);
  });

  it('checks stop_reason before reading content: refusal and max_tokens are failed plans with reasons', async () => {
    const refusal = reply('', 'refusal', { stop_details: { type: 'refusal', category: null, explanation: 'policy' } } as Partial<Message>);
    const refused = await model(new FakeClient([refusal])).plan(request);
    expect(refused).toMatchObject({ ok: false, kind: 'refusal' });
    expect(!refused.ok && refused.message).toContain('declined');
    const cut = await model(new FakeClient([reply('{"intents":[', 'max_tokens')])).plan(request);
    expect(cut).toMatchObject({ ok: false, kind: 'max_tokens' });
    expect(cut.usage.outputTokens).toBe(120);
  });

  it('maps the SDK typed errors to readable kinds', async () => {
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
      const result = await model(new FakeClient([error])).plan(request);
      expect(result, kind).toMatchObject({ ok: false, kind });
      if (!result.ok) expect(result.message.length).toBeGreaterThan(10);
    }
  });

  it('retries once on a reply that breaks the schema, telling the model what was wrong, then gives up', async () => {
    const bad = JSON.stringify({ intents: [{ villager: 'nobody', action: 'chop_tree' }], placements: [], note: '', completed: [] });
    const client = new FakeClient([reply(bad), reply(goodPlan)]);
    const ok = await model(client).plan(request);
    expect(ok).toMatchObject({ ok: true, calls: 2 });
    expect(ok.usage.inputTokens).toBe(1800);
    const retry = client.sent[1]?.messages[0]?.content;
    expect(retry).toContain(request.context);
    expect(retry).toContain('"nobody" is not one of');
    // The stable prefix is unchanged, so the retry still reads it from the cache.
    expect(client.sent[1]?.system).toEqual(client.sent[0]?.system);

    const twice = await model(new FakeClient([reply(bad), reply('not json')])).plan(request);
    expect(twice).toMatchObject({ ok: false, kind: 'invalid_plan', calls: 2 });
  });
});
