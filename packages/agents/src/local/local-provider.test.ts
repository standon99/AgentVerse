import { describe, expect, it, vi } from 'vitest';
import type { AgentEvent, VillagerProfile } from '@agent-village/protocol';
import { PermissionBroker } from '../permission-broker.js';
import { PathResolver } from '../trust/path-resolver.js';
import { TrustPolicy } from '../trust/trust-policy.js';
import { LocalAgentProvider } from './local-provider.js';
import { chatCompletionsUrl } from './chat-client.js';

const profile: VillagerProfile = {
  id: 'pip', name: 'Pip', providerId: 'local', local: { baseUrl: 'http://localhost:11434/v1/' },
  model: 'village-model', trust: 'ask-always', workspaceDir: process.cwd(), createdAt: '', lastActiveAt: '',
};

function setup(fetch: typeof globalThis.fetch) {
  let document: unknown;
  const store = {
    load: vi.fn(async () => document),
    save: vi.fn(async (value: unknown) => { document = structuredClone(value); }),
  };
  const events: AgentEvent[] = [];
  const emit = (event: AgentEvent): void => { events.push(event); };
  const permissions = new PermissionBroker({
    villagerId: profile.id,
    policy: new TrustPolicy(PathResolver.forCurrentPlatform(process.cwd())),
    context: () => ({ workspaceDir: profile.workspaceDir, trust: profile.trust, protectedDirs: [], appDataDirs: [] }),
    emit,
    newId: () => 'permission',
  });
  return {
    events, store,
    open: (resumeSessionId?: string) =>
      new LocalAgentProvider({ fetch, storeFor: () => store }).openSession({ profile, emit, permissions, resumeSessionId }),
  };
}

const encoder = new TextEncoder();
const frame = (content: string): string => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

function stream(...chunks: string[]): Response {
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }), { headers: { 'content-type': 'text/event-stream' } });
}

const jsonReply = (content: string): Response => Response.json({ choices: [{ message: { content } }] });

describe('local provider', () => {
  it('streams deltas, saves the exchange, and reloads it with the same session ID', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockImplementationOnce(async () => stream(frame('Hello, '), frame('friend!'), 'data: [DONE]\n\n'))
      .mockImplementationOnce(async () => jsonReply('Welcome back.'));
    const { events, open, store } = setup(fetch);
    await (await open()).runTurn('Hello!');
    expect(events.map((event) => event.type)).toEqual([
      'turn-started', 'session', 'status', 'text-delta', 'text-delta', 'message', 'turn-finished',
    ]);
    expect(events.filter((event) => event.type === 'text-delta').map((event) => event.text)).toEqual(['Hello, ', 'friend!']);
    expect(events).toContainEqual({ type: 'message', villagerId: 'pip', text: 'Hello, friend!' });
    expect(events.at(-1)).toMatchObject({ result: { status: 'completed' } });
    const sessionId = events.find((event) => event.type === 'session')?.sessionId;
    expect(sessionId).toMatch(/^local-/);
    expect(store.save).toHaveBeenCalledWith({ sessionId, history: [{ prompt: 'Hello!', reply: 'Hello, friend!' }] });
    const [url, request] = fetch.mock.calls[0]!;
    expect(url).toBe('http://localhost:11434/v1/chat/completions');
    expect(request).toMatchObject({ method: 'POST', headers: { 'content-type': 'application/json' } });
    const system = { role: 'system', content: expect.stringContaining('You are Pip') };
    expect(JSON.parse(String(request?.body))).toEqual({
      model: 'village-model', messages: [system, { role: 'user', content: 'Hello!' }], stream: true,
    });
    await (await open(sessionId)).runTurn('Remember me?');
    expect(store.load).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body)).messages).toEqual([
      system, { role: 'user', content: 'Hello!' }, { role: 'assistant', content: 'Hello, friend!' },
      { role: 'user', content: 'Remember me?' },
    ]);
    expect(events.filter((event) => event.type === 'session').map((event) => event.sessionId)).toEqual([sessionId, sessionId]);
    expect(events).toContainEqual({ type: 'message', villagerId: 'pip', text: 'Welcome back.' });
    expect(events.at(-1)).toMatchObject({ result: { status: 'completed' } });
  });

  it('aborts after a partial reply and leaves the saved conversation unchanged', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockImplementationOnce(async () => jsonReply('Saved'))
      .mockImplementationOnce(async () => new Response(new ReadableStream({
        start(controller) { controller.enqueue(encoder.encode(frame('Partial'))); },
      }), { headers: { 'content-type': 'text/event-stream' } }));
    const { events, open, store } = setup(fetch);
    const session = await open();
    await session.runTurn('Keep this');
    const pending = session.runTurn('Interrupt this');
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ type: 'text-delta', text: 'Partial' }));
    await session.interrupt();
    await pending;
    expect(fetch.mock.calls[1]?.[1]?.signal?.aborted).toBe(true);
    expect(events.at(-1)).toMatchObject({ result: { status: 'interrupted' } });
    expect(events.filter((event) => event.type === 'message')).toHaveLength(1);
    expect(store.save).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['unreachable', async () => { throw new TypeError('fetch failed'); }, /11434.*Is the server running/, 'provider'],
    ['missing model', async () => Response.json({ error: { message: 'pull missing-model first' } }, { status: 404 }), /pull missing-model first/, 'provider'],
    ['missing model (400)', async () => Response.json({ error: { message: 'model_not_found' } }, { status: 400 }), /model_not_found/, 'provider'],
    ['401', async () => new Response(null, { status: 401 }), /cannot send an API key/, 'auth'],
    ['403', async () => new Response(null, { status: 403 }), /cannot send an API key/, 'auth'],
    ['malformed SSE', async () => stream('data: bad json\n\n'), /malformed chat stream/, 'provider'],
    ['truncated SSE', async () => stream(frame('partial')), /malformed chat stream/, 'provider'],
    ['SSE error', async () => stream(frame('partial'), 'data: {"error":{"message":"Model unloaded"}}\n\n'), /Model unloaded/, 'provider'],
  ] as const)('finishes as failed for %s', async (_name, fetch, message, code) => {
    const { events, open, store } = setup(fetch);
    await (await open()).runTurn('Hello');
    expect(events).toContainEqual(expect.objectContaining({ type: 'error', code, message: expect.stringMatching(message) }));
    expect(events.at(-1)).toMatchObject({ result: { status: 'failed', errorMessage: expect.stringMatching(message) } });
    expect(store.save).not.toHaveBeenCalled();
  });

  it('times out after 60 seconds without bytes, restarting the clock on a chunk', async () => {
    vi.useFakeTimers();
    try {
      let body!: ReadableStreamDefaultController<Uint8Array>;
      const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(new ReadableStream({
        start(controller) { body = controller; },
      }), { headers: { 'content-type': 'text/event-stream' } }));
      const { events, open } = setup(fetch);
      const pending = (await open()).runTurn('Hello');
      await vi.advanceTimersByTimeAsync(59_000);
      body.enqueue(encoder.encode(frame('still here')));
      await vi.advanceTimersByTimeAsync(59_999);
      expect(events.at(-1)).toMatchObject({ type: 'text-delta', text: 'still here' });
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      expect(events).toContainEqual(expect.objectContaining({ type: 'error', code: 'provider', message: expect.stringContaining('60 seconds') }));
      expect(events.at(-1)).toMatchObject({ result: { status: 'failed' } });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps 40 history messages in pairs and always prepends the system prompt', async () => {
    let replyNumber = 0;
    const fetch = vi.fn<typeof globalThis.fetch>(async () => jsonReply(`reply ${replyNumber++}`));
    const { open, store } = setup(fetch);
    const session = await open();
    for (let number = 0; number <= 21; number++) await session.runTurn(`prompt ${number}`);
    const { messages } = JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body));
    const exchange = (number: number) => [
      { role: 'user', content: `prompt ${number}` },
      { role: 'assistant', content: `reply ${number}` },
    ];
    expect(messages).toEqual([
      { role: 'system', content: expect.stringContaining('no tools or file access') },
      ...Array.from({ length: 20 }, (_, index) => exchange(index + 1)).flat(),
      { role: 'user', content: 'prompt 21' },
    ]);
    expect(store.save.mock.lastCall?.[0]).toMatchObject({
      history: Array.from({ length: 20 }, (_, index) => ({ prompt: `prompt ${index + 2}`, reply: `reply ${index + 2}` })),
    });
  });
});

it.each([
  ['', '/chat/completions'],
  ['/', '/chat/completions'],
  ['/v1', '/v1/chat/completions'],
  ['/v1/', '/v1/chat/completions'],
])('joins the chat address with base path %s', (base, target) => {
  expect(chatCompletionsUrl(`http://localhost:8080${base}`)).toBe(`http://localhost:8080${target}`);
});
