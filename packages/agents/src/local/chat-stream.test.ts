import { expect, it } from 'vitest';
import { parseChatStream } from './chat-stream.js';

it('preserves split frames and skips comments and blank lines', () => {
  const partial = parseChatStream('\n\n: keepalive\r\n\r\ndata: {"choices":');
  expect(partial.next()).toEqual({ value: 'data: {"choices":', done: true });
  const complete = parseChatStream('data: {"choices":' + '[{"delta":{"content":"hello"}}]}\r\n\r\n\r\ndata: [DONE]\n\n');
  expect([...complete]).toEqual([{ text: 'hello', finished: false }, { done: true }]);
});

it('reports an error object after yielding earlier chunks', () => {
  const frames = parseChatStream('data: {"choices":[{"delta":{"content":"hello"}}]}\n\ndata: {"error":{"message":"unknown model"}}\n\n');
  expect(frames.next().value).toMatchObject({ text: 'hello' });
  expect(() => frames.next()).toThrow('unknown model');
});
