import { describe, expect, it } from 'vitest';
import { LOCAL_PRESETS, OpenAiCompatibleDirectorModel, type FetchLike, type ThinkingOff } from './openai-compatible-director-model.js';
import { sampleRequest } from './test-request.js';

interface Sent {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
}

type Scripted = { status: number; json?: unknown; text?: string } | Error;

/** A fake `fetch` that records requests and answers from a script. No network. */
function fakeFetch(replies: Scripted[]): { fetch: FetchLike; sent: Sent[] } {
  const sent: Sent[] = [];
  const fetch: FetchLike = (url, init) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> });
    const next = replies.shift();
    if (next === undefined) return Promise.reject(new Error('no scripted reply'));
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve({
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      json: () => Promise.resolve(next.json),
      text: () => Promise.resolve(next.text ?? JSON.stringify(next.json ?? '')),
    });
  };
  return { fetch, sent };
}

function completion(content: string, finish = 'stop', usage: Record<string, unknown> = { prompt_tokens: 2100, completion_tokens: 90 }): { status: number; json: unknown } {
  return { status: 200, json: { choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: finish }], usage } };
}

const { request, villager } = sampleRequest();
const goodPlan = JSON.stringify({ intents: [{ villager, action: 'fish', target: { landmark: 'lake_1' } }], placements: [], note: 'Fishing.', completed: [] });

function model(fetch: FetchLike, thinkingOff: ThinkingOff = 'reasoning_effort'): OpenAiCompatibleDirectorModel {
  return new OpenAiCompatibleDirectorModel({ baseUrl: 'http://192.168.1.20:11434/v1/', model: 'qwen3.5:4b', thinkingOff, fetch });
}

describe('OpenAiCompatibleDirectorModel request', () => {
  it('posts a chat completion with a json_schema response format to {baseUrl}/chat/completions', async () => {
    const f = fakeFetch([completion(goodPlan)]);
    const result = await model(f.fetch).plan(request);
    expect(result).toMatchObject({ ok: true, calls: 1, plan: { note: 'Fishing.' } });
    const sent = f.sent[0];
    expect(sent?.url).toBe('http://192.168.1.20:11434/v1/chat/completions');
    expect(sent?.headers).toEqual({ 'content-type': 'application/json' });
    expect(sent?.body['model']).toBe('qwen3.5:4b');
    expect(sent?.body['messages']).toEqual([
      { role: 'system', content: request.system },
      { role: 'user', content: request.context },
    ]);
    expect(sent?.body['response_format']).toMatchObject({ type: 'json_schema', json_schema: { name: 'director_plan', strict: true } });
    expect(sent?.body['stream']).toBe(false);
    expect(sent?.body['reasoning_effort']).toBe('none');
  });

  it('uses hosted JSON mode with bearer auth and reports unknown-price usage', async () => {
    const f = fakeFetch([completion(goodPlan)]);
    const brain = new OpenAiCompatibleDirectorModel({
      baseUrl: 'https://api.openai.com/v1', model: 'gpt-5-mini', openAi: true,
      getApiKey: () => 'fake-key', fetch: f.fetch,
    });
    expect(await brain.plan(request)).toMatchObject({ ok: true, usage: { inputTokens: 2100, outputTokens: 90 } });
    expect(brain.priceKey).toBe('openai:gpt-5-mini');
    expect(f.sent[0]).toMatchObject({
      url: 'https://api.openai.com/v1/chat/completions',
      headers: { authorization: 'Bearer fake-key' },
      body: { model: 'gpt-5-mini', stream: false, store: false, response_format: { type: 'json_object' } },
    });
    expect(f.sent[0]?.body).not.toHaveProperty('max_tokens');
    expect(f.sent[0]?.body).not.toHaveProperty('temperature');
  });

  it('turns thinking off the way each server expects', async () => {
    const body = (off: ThinkingOff): Record<string, unknown> => model(fakeFetch([]).fetch, off).buildBody(request, request.context);
    expect(body('chat_template_kwargs')['chat_template_kwargs']).toEqual({ enable_thinking: false });
    expect(body('chat_template_kwargs')).not.toHaveProperty('reasoning_effort');
    const tagged = body('no_think_tag')['messages'] as { content: string }[];
    expect(tagged[1]?.content.endsWith('/no_think')).toBe(true);
    expect(body('none')).not.toHaveProperty('reasoning_effort');
    expect(body('none')).not.toHaveProperty('chat_template_kwargs');
    expect(LOCAL_PRESETS.ollama).toEqual({ baseUrl: 'http://localhost:11434/v1', thinkingOff: 'reasoning_effort' });
  });

  it('reads usage with cached prompt tokens kept apart', async () => {
    const f = fakeFetch([completion(goodPlan, 'stop', { prompt_tokens: 2000, completion_tokens: 80, prompt_tokens_details: { cached_tokens: 1500 } })]);
    expect((await model(f.fetch).plan(request)).usage).toEqual({ inputTokens: 500, outputTokens: 80, cacheReadTokens: 1500, cacheWriteTokens: 0 });
  });

  it('strips a <think> block a model emits anyway', async () => {
    const f = fakeFetch([completion(`<think>I should fish.</think>${goodPlan}`)]);
    expect(await model(f.fetch).plan(request)).toMatchObject({ ok: true });
  });
});

describe('OpenAiCompatibleDirectorModel validation and failures', () => {
  it('validates every reply and retries once with the problems spelled out', async () => {
    // Well-formed but wrong: the kind of answer small models give.
    const wrong = JSON.stringify({ intents: [{ villager, action: 'fly_to_moon' }], placements: [], note: 'x', completed: [] });
    const f = fakeFetch([completion(wrong), completion(goodPlan)]);
    const result = await model(f.fetch).plan(request);
    expect(result).toMatchObject({ ok: true, calls: 2 });
    expect(result.usage.inputTokens).toBe(4200);
    const retryUser = (f.sent[1]?.body['messages'] as { content: string }[])[1]?.content ?? '';
    expect(retryUser).toContain('Your previous reply was not usable');
    expect(retryUser).toContain('"fly_to_moon"');

    const g = fakeFetch([completion(wrong), completion(wrong), completion(goodPlan)]);
    expect(await model(g.fetch).plan(request)).toMatchObject({ ok: false, kind: 'invalid_plan', calls: 2 });
    expect(g.sent).toHaveLength(2);
  });

  it('reports a cut-off reply, a missing model, a down server and a refusal readably, without retrying them', async () => {
    const cut = fakeFetch([completion('{"intents":[', 'length')]);
    expect(await model(cut.fetch).plan(request)).toMatchObject({ ok: false, kind: 'max_tokens' });
    const missing = fakeFetch([{ status: 404, text: 'model "qwen3.5:4b" not found, try pulling it first' }]);
    const r404 = await model(missing.fetch).plan(request);
    expect(r404).toMatchObject({ ok: false, kind: 'not_found' });
    expect(!r404.ok && r404.message).toContain('Pull or load it first');
    const down = fakeFetch([new TypeError('fetch failed')]);
    const rDown = await model(down.fetch).plan(request);
    expect(rDown).toMatchObject({ ok: false, kind: 'network', calls: 1 });
    expect(!rDown.ok && rDown.message).toContain('Is the server running?');
    const refusal = fakeFetch([{ status: 200, json: { choices: [{ message: { role: 'assistant', content: null, refusal: 'no' }, finish_reason: 'stop' }] } }]);
    expect(await model(refusal.fetch).plan(request)).toMatchObject({ ok: false, kind: 'refusal' });
  });

  it('sends a bearer key only when the host supplies one', async () => {
    const f = fakeFetch([completion(goodPlan)]);
    await new OpenAiCompatibleDirectorModel({ baseUrl: 'http://box:8080/v1', model: 'm', getApiKey: () => 'proxy-token-for-test', fetch: f.fetch }).plan(request);
    expect(f.sent[0]?.headers['authorization']).toBe('Bearer proxy-token-for-test');
  });
});
