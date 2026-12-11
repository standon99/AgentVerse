import { OPENAI_BASE_URL, type AgentErrorCode, type TurnResult } from '@agentverse/protocol';
import { asRecord, MALFORMED_STREAM, parseChatStream, serverMessage } from './chat-stream.js';

export interface ChatMessage {
  readonly role: 'system' | 'user' | 'assistant';
  readonly content: string;
}

export class LocalAuthError extends Error {}

/** An OpenAI failure safe to show in chat. */
export class OpenAiChatError extends Error {
  constructor(message: string, readonly code: AgentErrorCode = 'provider') {
    super(message);
  }
}

export function chatCompletionsUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
}

/** Fetch and body reads must stop even if the transport is still waiting for data. */
function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = (): void => {
      signal.removeEventListener('abort', abort);
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    void operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** Sends a text conversation to OpenAI and reports token counts when supplied. */
export async function chatOpenAi(
  fetchRequest: typeof fetch,
  getKey: () => Promise<string | undefined>,
  model: string,
  messages: readonly ChatMessage[],
  controller: AbortController,
): Promise<{ readonly reply: string; readonly usage: Pick<TurnResult, 'inputTokens' | 'outputTokens'> }> {
  const { signal } = controller;
  const key = await abortable(getKey(), signal).catch(() => undefined);
  signal.throwIfAborted();
  if (!key) throw new OpenAiChatError('No OpenAI API key is stored. Add one in Town hall Settings.', 'no-credentials');
  const timeout = setTimeout(() => controller.abort(new OpenAiChatError('OpenAI did not answer in time.')), 60_000);
  try {
    const response = await abortable(fetchRequest(chatCompletionsUrl(OPENAI_BASE_URL), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({ model, messages, stream: false, store: false }),
      redirect: 'error',
      signal,
    }), signal);
    if (response.status === 401 || response.status === 403) throw new OpenAiChatError('OpenAI rejected the API key.', 'auth');
    if (response.status === 429) throw new OpenAiChatError('OpenAI is rate limiting requests or the account is out of quota.');
    if (response.status === 404) throw new OpenAiChatError('OpenAI could not find that model.');
    if (!response.ok) throw new OpenAiChatError('OpenAI rejected the chat request.');
    const payload = asRecord(await abortable(response.json(), signal));
    const choices = payload['choices'];
    const first = asRecord(Array.isArray(choices) ? choices[0] : undefined);
    const content = asRecord(first['message'])['content'];
    if (typeof content !== 'string') throw new OpenAiChatError('OpenAI sent no chat message.');
    const tokens = asRecord(payload['usage']);
    const input = tokens['prompt_tokens'];
    const output = tokens['completion_tokens'];
    return {
      reply: content.replaceAll(key, '[redacted]'),
      usage: {
        ...(typeof input === 'number' && Number.isFinite(input) ? { inputTokens: input } : {}),
        ...(typeof output === 'number' && Number.isFinite(output) ? { outputTokens: output } : {}),
      },
    };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof OpenAiChatError) throw error;
    throw new OpenAiChatError('Could not reach OpenAI or read its reply. Check your connection.');
  } finally {
    clearTimeout(timeout);
  }
}

/** Streams a text conversation from a local OpenAI-compatible server. */
export async function chat(
  fetchRequest: typeof fetch,
  baseUrl: string,
  model: string,
  messages: readonly ChatMessage[],
  controller: AbortController,
  onDelta: (text: string) => void,
): Promise<string> {
  const { signal } = controller;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const watchForBytes = (): void => {
    clearTimeout(timeout);
    timeout = setTimeout(() => controller.abort(new Error(
      `The local model at ${baseUrl} did not answer in time. No response bytes arrived for 60 seconds.`,
    )), 60_000);
  };
  try {
    signal.throwIfAborted();
    try {
      const url = new URL(baseUrl);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    } catch {
      throw new Error('Enter an HTTP or HTTPS base URL for the local server, without credentials, a query or a fragment.');
    }
    if (!model.trim()) throw new Error('Enter the model name shown by your local server in Settings.');
    watchForBytes();
    let response: Response;
    try {
      response = await abortable(fetchRequest(chatCompletionsUrl(baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages, stream: true }),
        signal,
      }), signal);
    } catch {
      signal.throwIfAborted();
      throw new Error(`Could not reach the local model at ${baseUrl}. Is the server running?`);
    }
    signal.throwIfAborted();
    if (response.status === 401 || response.status === 403) {
      controller.abort();
      throw new LocalAuthError(`The server at ${baseUrl} refused the request. This version cannot send an API key.`);
    }
    let buffer = '';
    let reply = '';
    let finished = false;
    const streaming = response.ok && (response.headers.get('content-type') ?? '').toLowerCase().includes('text/event-stream');
    const accept = (text: string): void => {
      if (text === '') return;
      reply += text;
      onDelta(text);
    };
    const parse = (end: boolean): boolean => {
      const events = parseChatStream(buffer, end);
      let event = events.next();
      while (!event.done) {
        if (event.value.done) return true;
        finished ||= event.value.finished === true;
        if (event.value.text !== undefined) accept(event.value.text);
        signal.throwIfAborted();
        event = events.next();
      }
      buffer = event.value;
      return false;
    };

    const reader = response.body?.getReader();
    if (reader !== undefined) {
      try {
        const decoder = new TextDecoder();
        while (true) {
          const chunk = await abortable(reader.read(), signal).catch(() => {
            signal.throwIfAborted();
            throw new Error(`The connection to the local model at ${baseUrl} closed while reading its reply. Check that the server is running.`);
          });
          signal.throwIfAborted();
          if (chunk.done) break;
          if (chunk.value.byteLength > 0) watchForBytes();
          buffer += decoder.decode(chunk.value, { stream: true });
          if (streaming && parse(false)) return reply;
        }
        buffer += decoder.decode();
      } finally {
        void reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    }
    if (streaming) {
      if (!parse(true) && !finished) throw new Error(MALFORMED_STREAM);
      return reply;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(buffer);
    } catch {
      if (response.ok) throw new Error('The local server sent a reply that is not JSON.');
    }
    const detail = serverMessage(payload);
    if (response.status === 404) {
      const serverDetail = detail || buffer.trim();
      const guidance = `No model "${model}" at ${baseUrl}. Pull or load it first, and check the base URL.`;
      throw new Error(serverDetail ? `${guidance} ${serverDetail}` : guidance);
    }
    if (!response.ok || detail !== undefined) {
      throw new Error(detail || `The server at ${baseUrl} rejected the request (${response.status}).`);
    }
    const choices = asRecord(payload)['choices'];
    const first = asRecord(Array.isArray(choices) ? choices[0] : undefined);
    const content = asRecord(first['message'])['content'];
    if (typeof content !== 'string') throw new Error('The local server sent no chat message.');
    accept(content);
    return reply;
  } finally {
    clearTimeout(timeout);
  }
}
