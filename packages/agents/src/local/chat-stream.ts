interface StreamEvent {
  readonly text?: string;
  readonly finished?: boolean;
  readonly done?: boolean;
}

export const MALFORMED_STREAM = 'The local server sent a malformed chat stream. Check that the address serves OpenAI-compatible chat completions.';

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
}

export function serverMessage(payload: unknown): string | undefined {
  const error = asRecord(payload)['error'];
  if (typeof error === 'string') return error;
  const message = asRecord(error)['message'];
  return typeof message === 'string' ? message : undefined;
}

function readEvent(data: string): StreamEvent {
  if (data.trim() === '[DONE]') return { done: true };
  let payload: unknown;
  try {
    payload = JSON.parse(data);
  } catch {
    throw new Error(MALFORMED_STREAM);
  }
  const message = serverMessage(payload);
  if (message !== undefined) throw new Error(message);
  const { choices } = asRecord(payload);
  if (!Array.isArray(choices)) throw new Error(MALFORMED_STREAM);
  if (choices.length === 0) return {}; // Usage-only chunk.
  const choice = asRecord(choices[0]);
  const delta = choice['delta'];
  const finished = typeof choice['finish_reason'] === 'string';
  const content = asRecord(delta)['content'];
  if ((!finished && (typeof delta !== 'object' || delta === null)) ||
      (content != null && typeof content !== 'string')) throw new Error(MALFORMED_STREAM);
  return { ...(typeof content === 'string' ? { text: content } : {}), finished };
}

/** Reads complete SSE frames and returns the remainder for the next chunk. */
export function* parseChatStream(input: string, end = false): Generator<StreamEvent, string> {
  const frames = (end ? input + '\n\n' : input).split(/\r?\n\r?\n/);
  const remainder = frames.pop() ?? '';
  for (const frame of frames) {
    const data = frame.split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /, ''))
      .join('\n');
    if (data !== '') yield readEvent(data);
  }
  return remainder;
}
