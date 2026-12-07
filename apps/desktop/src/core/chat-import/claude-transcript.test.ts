import { describe, expect, it } from 'vitest';
import { readTranscript, UNTITLED_SESSION } from './claude-transcript.js';
import { importedJournal, MAX_IMPORTED_ENTRIES } from './imported-conversation.js';

const FALLBACK = '2026-01-01T00:00:00.000Z';

/** Lines shaped as Claude Code writes them; only the fields the reader relies on, plus some it ignores. */
const line = {
  user: (content: unknown, timestamp: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ type: 'user', uuid: 'u', parentUuid: null, sessionId: 's', cwd: '/home/you/garden', version: '2.1.0', message: { role: 'user', content }, timestamp, ...extra }),
  assistant: (content: unknown, timestamp: string, id = 'msg_1', extra: Record<string, unknown> = {}) =>
    JSON.stringify({ type: 'assistant', uuid: 'a', sessionId: 's', message: { id, role: 'assistant', model: 'claude', content }, timestamp, ...extra }),
};

describe('reading a Claude Code transcript', () => {
  it('keeps the user prompts and the text replies in order, with their times, and leaves tools and thinking out', () => {
    const contents = readTranscript(
      [
        JSON.stringify({ type: 'file-history-snapshot', messageId: 'x', snapshot: {} }),
        line.user('Plant tomatoes along the fence', '2026-05-01T10:00:00Z'),
        line.assistant([{ type: 'thinking', thinking: 'secret plan' }], '2026-05-01T10:00:05Z', 'msg_1'),
        line.assistant([{ type: 'text', text: 'Looking at the beds first.' }], '2026-05-01T10:00:06Z', 'msg_1'),
        line.assistant([{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/a' } }], '2026-05-01T10:00:07Z', 'msg_1'),
        line.user([{ type: 'tool_result', tool_use_id: 't1', content: 'file text' }], '2026-05-01T10:00:08Z', { toolUseResult: {} }),
        line.assistant([{ type: 'text', text: 'Done: six plants, 50 cm apart.' }], '2026-05-01T10:00:09Z', 'msg_2'),
        line.user([{ type: 'text', text: 'Thanks!' }, { type: 'image', source: {} }], '2026-05-01T10:01:00Z'),
      ],
      FALLBACK,
    );
    expect(contents.messages).toEqual([
      { role: 'user', text: 'Plant tomatoes along the fence', at: '2026-05-01T10:00:00.000Z' },
      { role: 'assistant', text: 'Looking at the beds first.', at: '2026-05-01T10:00:06.000Z' },
      { role: 'assistant', text: 'Done: six plants, 50 cm apart.', at: '2026-05-01T10:00:09.000Z' },
      { role: 'user', text: 'Thanks!', at: '2026-05-01T10:01:00.000Z' },
    ]);
    expect(contents.messageCount).toBe(4);
    expect(contents.cwd).toBe('/home/you/garden');
    expect(contents.title).toBe('Plant tomatoes along the fence');
  });

  it('joins the text blocks of one reply written over several lines', () => {
    const contents = readTranscript(
      [
        line.user('Hi', '2026-05-01T10:00:00Z'),
        line.assistant([{ type: 'text', text: 'First part.' }], '2026-05-01T10:00:01Z', 'msg_9'),
        line.assistant([{ type: 'text', text: 'Second part.' }], '2026-05-01T10:00:02Z', 'msg_9'),
      ],
      FALLBACK,
    );
    expect(contents.messages.map((m) => m.text)).toEqual(['Hi', 'First part.\n\nSecond part.']);
    expect(contents.messageCount).toBe(2);
  });

  it('skips helper-agent, meta, command and compact-summary lines, and lines it does not recognise', () => {
    const contents = readTranscript(
      [
        'not json at all',
        '[1, 2, 3]',
        '{"type": "user", "message": ',
        JSON.stringify({ type: 'queue-operation', operation: 'enqueue' }),
        JSON.stringify({ type: 'something-new', text: 'ignored' }),
        line.user('Caveat: messages below were generated', '2026-05-01T09:00:00Z', { isMeta: true }),
        line.user('<command-name>/clear</command-name>', '2026-05-01T09:00:01Z'),
        line.user('<local-command-stdout>cleared</local-command-stdout>', '2026-05-01T09:00:02Z'),
        line.user('This session is being continued from a previous conversation', '2026-05-01T09:00:03Z', { isCompactSummary: true }),
        line.user('[Request interrupted by user]', '2026-05-01T09:00:04Z'),
        line.user('Helper prompt', '2026-05-01T09:00:05Z', { isSidechain: true }),
        line.assistant([{ type: 'text', text: 'Helper reply' }], '2026-05-01T09:00:06Z', 'msg_h', { isSidechain: true }),
        line.assistant([{ type: 'text', text: 'API Error: 500' }], '2026-05-01T09:00:07Z', 'msg_e', { isApiErrorMessage: true }),
        line.user({ unexpected: 'shape' }, '2026-05-01T09:00:08Z'),
        line.user('The real question', '2026-05-01T09:00:09Z'),
      ],
      FALLBACK,
    );
    expect(contents.messages).toEqual([{ role: 'user', text: 'The real question', at: '2026-05-01T09:00:09.000Z' }]);
    expect(contents.title).toBe('The real question');
  });

  it('names the session by its custom title, else its summary, else its first prompt cleaned like any chat title', () => {
    const prompt = line.user('Please refactor the watering schedule.\nIt is a mess', '2026-05-01T10:00:00Z');
    const summary = JSON.stringify({ type: 'summary', summary: 'Watering schedule refactor', leafUuid: 'l' });
    const custom = JSON.stringify({ type: 'custom-title', customTitle: 'My   garden work', sessionId: 's' });
    expect(readTranscript([prompt], FALLBACK).title).toBe('Please refactor the watering schedule');
    expect(readTranscript([summary, prompt], FALLBACK).title).toBe('Watering schedule refactor');
    expect(readTranscript([summary, prompt, custom], FALLBACK).title).toBe('My garden work');
    expect(readTranscript([JSON.stringify({ type: 'summary' })], FALLBACK).title).toBe(UNTITLED_SESSION);
  });

  it('gives a message without a readable time the time before it, or the fallback', () => {
    const contents = readTranscript([line.user('One', 'garbage'), line.assistant([{ type: 'text', text: 'Two' }], '2026-05-01T10:00:00Z'), line.user('Three', '')], FALLBACK);
    expect(contents.messages.map((m) => m.at)).toEqual([FALLBACK, '2026-05-01T10:00:00.000Z', '2026-05-01T10:00:00.000Z']);
  });

  it('keeps only the most recent 300 messages but counts them all', () => {
    const lines = Array.from({ length: 350 }, (_, i) => line.user(`Prompt ${i}`, new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()));
    const contents = readTranscript(lines, FALLBACK);
    expect(contents.messageCount).toBe(350);
    expect(contents.messages).toHaveLength(MAX_IMPORTED_ENTRIES);
    expect(contents.messages[0]?.text).toBe('Prompt 50');
    expect(contents.messages.at(-1)?.text).toBe('Prompt 349');
    expect(readTranscript(lines, FALLBACK, 0)).toMatchObject({ messageCount: 350, messages: [] });
  });
});

describe('the imported journal', () => {
  it('keeps the most recent 300 entries in order with their original times and fresh ids', () => {
    let n = 0;
    const messages = Array.from({ length: 320 }, (_, i) => ({ role: i % 2 === 0 ? ('user' as const) : ('assistant' as const), text: ` m${i} `, at: `2026-01-01T00:${String(i % 60).padStart(2, '0')}:00.000Z` }));
    const journal = importedJournal(messages, () => `e${++n}`);
    expect(journal).toHaveLength(300);
    expect(journal[0]).toEqual({ id: 'e1', at: messages[20]!.at, role: 'user', text: 'm20' });
    expect(journal.at(-1)).toMatchObject({ role: 'assistant', text: 'm319' });
  });
});
