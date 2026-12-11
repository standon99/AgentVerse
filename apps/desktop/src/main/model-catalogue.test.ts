import { afterEach, expect, it, vi } from 'vitest';
import { CLAUDE_MODEL_CHOICES, OPENAI_MODEL_CHOICES } from '@agentverse/protocol';
import { ModelCatalogue } from './model-catalogue.js';

afterEach(() => vi.useRealTimers());

function models(...ids: string[]): Response {
  return Response.json({ data: ids.map((id) => ({ id, display_name: id })) });
}

it('merges Claude models with built-ins first and omits echoed keys', async () => {
  const marker = 'fake-' + 'anthropic-secret';
  const fetchModels = vi.fn<typeof fetch>().mockResolvedValue(models(CLAUDE_MODEL_CHOICES[0]!.id, 'claude-extra', marker));
  const catalogue = new ModelCatalogue(async () => marker, fetchModels);
  const result = await catalogue.list({ provider: 'claude' });
  expect(result.models).toEqual([...CLAUDE_MODEL_CHOICES, { id: 'claude-extra', label: 'claude-extra' }]);
  expect(JSON.stringify(result)).not.toContain(marker);
  expect(fetchModels.mock.calls[0]?.[1]?.headers).toMatchObject({ 'x-api-key': marker });
});

it('follows the Anthropic cursor within the same model list request', async () => {
  const fetchModels = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ data: [{ id: 'claude-extra' }], has_more: true, last_id: 'claude-extra' }))
    .mockResolvedValueOnce(models('claude-older'));
  const catalogue = new ModelCatalogue(async () => 'fake-anthropic', fetchModels);
  const result = await catalogue.list({ provider: 'claude' });
  expect(result.models.slice(-2).map(({ id }) => id)).toEqual(['claude-extra', 'claude-older']);
  expect(fetchModels.mock.calls[1]?.[0]).toBe('https://api.anthropic.com/v1/models?after_id=claude-extra');
});

it('filters OpenAI models and orders the newer GPT families first', async () => {
  const fetchModels = vi.fn<typeof fetch>().mockResolvedValue(models(
    'gpt-4.1-mini', 'gpt-5', 'gpt-5.2', 'gpt-audio', 'gpt-realtime', 'gpt-image-1',
    'text-embedding-3-large', 'omni-moderation-latest', 'tts-1', 'whisper-1', 'gpt-5-pro',
  ));
  const catalogue = new ModelCatalogue(async () => 'fake-openai', fetchModels);
  const result = await catalogue.list({ provider: 'openai' });
  expect(result.models.map(({ id }) => id)).toEqual(['gpt-5.2', 'gpt-5', 'gpt-4.1-mini']);
  expect(fetchModels.mock.calls[0]?.[0]).toBe('https://api.openai.com/v1/models');
});

it('uses built-ins without a key or if the hosted request fails', async () => {
  const fetchModels = vi.fn<typeof fetch>().mockRejectedValue(new Error('sensitive detail'));
  const catalogue = new ModelCatalogue(async (provider) => provider === 'openai' ? 'fake-openai' : undefined, fetchModels);
  expect((await catalogue.list({ provider: 'claude' })).models).toEqual(CLAUDE_MODEL_CHOICES);
  expect(fetchModels).not.toHaveBeenCalled();
  expect(await catalogue.list({ provider: 'openai' })).toEqual({
    models: OPENAI_MODEL_CHOICES,
    status: 'The provider’s model list was unavailable. Showing built-in models.',
  });
});

it('caches by local address for five minutes and refreshes on request', async () => {
  let now = 0;
  const fetchModels = vi.fn<typeof fetch>().mockImplementation(async () => models('installed'));
  const catalogue = new ModelCatalogue(async () => undefined, fetchModels, () => now);
  const first = { provider: 'local', baseUrl: 'http://localhost:1234/v1/' } as const;
  expect((await catalogue.list(first)).models).toEqual([{ id: 'installed', label: 'installed' }]);
  expect(fetchModels.mock.calls[0]?.[0]).toBe('http://localhost:1234/v1/models');
  expect(fetchModels.mock.calls[0]?.[1]?.headers).toEqual({});
  now = 299_999;
  await catalogue.list(first);
  expect(fetchModels).toHaveBeenCalledTimes(1);
  await catalogue.list({ ...first, refresh: true });
  await catalogue.list({ ...first, baseUrl: 'http://localhost:8080/v1' });
  expect(fetchModels).toHaveBeenCalledTimes(3);
  now += 300_000;
  await catalogue.list(first);
  expect(fetchModels).toHaveBeenCalledTimes(4);
});

it('stops waiting after five seconds and gives a plain local status', async () => {
  vi.useFakeTimers();
  const fetchModels = vi.fn<typeof fetch>().mockImplementation(() => new Promise(() => {}));
  const catalogue = new ModelCatalogue(async () => undefined, fetchModels);
  const pending = catalogue.list({ provider: 'local', baseUrl: 'http://localhost:8080/v1' });
  await vi.advanceTimersByTimeAsync(5_000);
  expect(await pending).toEqual({ models: [], status: 'No model list answered at that address.' });
  expect(fetchModels.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});
