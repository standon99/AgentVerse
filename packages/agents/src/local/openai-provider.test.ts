import { afterEach, expect, it, vi } from 'vitest';
import type { AgentEvent, VillagerProfile } from '@agentverse/protocol';
import { PermissionBroker } from '../permission-broker.js';
import { PathResolver } from '../trust/path-resolver.js';
import { TrustPolicy } from '../trust/trust-policy.js';
import { OpenAiAgentProvider } from './local-provider.js';

const marker = 'fake-' + 'openai-secret';
const profile: VillagerProfile = {
  id: 'pip', name: 'Pip', providerId: 'openai', model: 'gpt-5-mini', trust: 'ask-always',
  workspaceDir: '/workspace', createdAt: '', lastActiveAt: '',
};

async function setup(fetchReply: typeof fetch, key: string | null = marker) {
  const events: AgentEvent[] = [];
  const save = vi.fn(async (_document: unknown) => {});
  const emit = (event: AgentEvent): void => { events.push(event); };
  const permissions = new PermissionBroker({
    villagerId: profile.id,
    policy: new TrustPolicy(PathResolver.forCurrentPlatform(process.cwd())),
    context: () => ({ workspaceDir: profile.workspaceDir, trust: profile.trust, protectedDirs: [], appDataDirs: [] }),
    emit,
    newId: () => 'permission',
  });
  const session = await new OpenAiAgentProvider({
    fetch: fetchReply, getApiKey: async () => key ?? undefined, storeFor: () => ({ load: async () => undefined, save }),
  }).openSession({ profile, emit, permissions });
  return { events, save, session };
}

afterEach(() => vi.useRealTimers());

it('sends a text-only chat request and reports the returned tokens', async () => {
  const fetchReply = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    choices: [{ message: { content: 'Hello ' + marker } }],
    usage: { prompt_tokens: 12, completion_tokens: 4 },
  }));
  const { events, save, session } = await setup(fetchReply);
  await session.runTurn('Hello');
  const [url, request] = fetchReply.mock.calls[0]!;
  expect(url).toBe('https://api.openai.com/v1/chat/completions');
  expect(request?.method).toBe('POST');
  expect(request?.headers).toMatchObject({ authorization: 'Bearer ' + marker });
  expect(JSON.parse(String(request?.body))).toEqual({
    model: 'gpt-5-mini', stream: false, store: false,
    messages: [{ role: 'system', content: expect.any(String) }, { role: 'user', content: 'Hello' }],
  });
  expect(events.at(-1)).toMatchObject({ result: { status: 'completed', inputTokens: 12, outputTokens: 4 } });
  expect(events.at(-1)).not.toHaveProperty('result.costUsd');
  expect(JSON.stringify([events, save.mock.calls])).not.toContain(marker);
});

it.each([
  [401, 'OpenAI rejected the API key.'],
  [429, 'OpenAI is rate limiting requests or the account is out of quota.'],
  [404, 'OpenAI could not find that model.'],
])('uses a safe sentence for HTTP %s', async (status, message) => {
  const { events, session } = await setup(async () => new Response(marker, { status }));
  await session.runTurn('Hello');
  expect(events.find((event) => event.type === 'error')).toMatchObject({ message });
  expect(JSON.stringify(events)).not.toContain(marker);
});

it('tells the user where to add a missing key', async () => {
  const fetchReply = vi.fn<typeof fetch>();
  const { events, session } = await setup(fetchReply, null);
  await session.runTurn('Hello');
  expect(events.find((event) => event.type === 'error')).toMatchObject({
    code: 'no-credentials', message: 'No OpenAI API key is stored. Add one in Town hall Settings.',
  });
  expect(fetchReply).not.toHaveBeenCalled();
});

it('uses a safe network failure sentence', async () => {
  const { events, session } = await setup(async () => { throw new Error(marker); });
  await session.runTurn('Hello');
  expect(events.find((event) => event.type === 'error')).toMatchObject({
    message: 'Could not reach OpenAI or read its reply. Check your connection.',
  });
  expect(JSON.stringify(events)).not.toContain(marker);
});

it('stops waiting for a stalled reply', async () => {
  vi.useFakeTimers();
  const { events, session } = await setup(async () => new Promise(() => {}));
  const pending = session.runTurn('Hello');
  await vi.advanceTimersByTimeAsync(60_000);
  await pending;
  expect(events.find((event) => event.type === 'error')).toMatchObject({ message: 'OpenAI did not answer in time.' });
});
