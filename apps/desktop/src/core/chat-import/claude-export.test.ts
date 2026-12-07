import { describe, expect, it } from 'vitest';
import { NOT_AN_EXPORT, parseClaudeExport, UNTITLED_CONVERSATION } from './claude-export.js';

/** A made-up export in the shape claude.ai uses, with the odd cases the parser must survive. */
const FIXTURE = [
  {
    uuid: 'conv-1',
    name: 'Sourdough starter',
    created_at: '2026-03-01T09:00:00.000000+00:00',
    updated_at: '2026-03-02T10:00:00.000000+00:00',
    account: { uuid: 'acct' },
    chat_messages: [
      { uuid: 'm1', sender: 'human', text: 'How do I keep a starter alive?', created_at: '2026-03-01T09:00:00Z', attachments: [], files: [] },
      {
        uuid: 'm2',
        sender: 'assistant',
        text: 'Ignored when content parts have text',
        content: [
          { type: 'thinking', thinking: 'hidden' },
          { type: 'text', text: 'Feed it weekly.' },
          { type: 'tool_use', name: 'web_search', input: {} },
          { type: 'text', text: 'Keep it cool.' },
        ],
        created_at: '2026-03-01T09:00:10Z',
      },
      { uuid: 'm3', sender: 'system', text: 'unknown sender, ignored', created_at: '2026-03-01T09:00:20Z' },
      { uuid: 'm4', sender: 'human', text: '   ', created_at: '2026-03-01T09:00:30Z' },
      { uuid: 'm5', sender: 'human', content: [{ type: 'text', text: 'And in summer?' }], created_at: 'not a time' },
    ],
  },
  { uuid: 'conv-2', name: '', created_at: '2026-04-01T00:00:00Z', updated_at: '2026-04-01T00:00:00Z', chat_messages: [{ sender: 'human', text: 'Plan a coast walk. Three days.', created_at: '2026-04-01T00:00:00Z' }] },
  { uuid: 'conv-3', name: 'Nothing said yet', created_at: '2026-04-02T00:00:00Z', chat_messages: [] },
  { uuid: 'conv-4', created_at: '2026-04-03T00:00:00Z', chat_messages: [{ sender: 'assistant', text: 'Only the assistant spoke' }] },
  'a stray string',
  { uuid: 'not-a-conversation', name: 'no messages list' },
  { uuid: 'conv-1', name: 'A duplicate id', chat_messages: [] },
];

describe('parsing a claude.ai export', () => {
  const parsed = parseClaudeExport(JSON.stringify(FIXTURE));

  it('reads each conversation with its name, time and messages in order', () => {
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.conversations.map((c) => c.id)).toEqual(['conv-1', 'conv-2', 'conv-3', 'conv-4']);
    const first = parsed.conversations[0]!;
    expect(first.title).toBe('Sourdough starter');
    expect(first.lastActiveAt).toBe('2026-03-02T10:00:00.000Z');
    expect(first.messages).toEqual([
      { role: 'user', text: 'How do I keep a starter alive?', at: '2026-03-01T09:00:00.000Z' },
      { role: 'assistant', text: 'Feed it weekly.\n\nKeep it cool.', at: '2026-03-01T09:00:10.000Z' },
      // No readable time: the one before it.
      { role: 'user', text: 'And in summer?', at: '2026-03-01T09:00:10.000Z' },
    ]);
  });

  it('names a conversation without a name by its first prompt, or plainly when there is none', () => {
    if (!parsed.ok) throw new Error('expected an export');
    expect(parsed.conversations[1]?.title).toBe('Plan a coast walk');
    expect(parsed.conversations[3]?.title).toBe(UNTITLED_CONVERSATION);
  });

  it('keeps empty conversations as empty, for the listing to leave out', () => {
    if (!parsed.ok) throw new Error('expected an export');
    expect(parsed.conversations[2]).toMatchObject({ title: 'Nothing said yet', messages: [] });
  });

  it('accepts `messages`, `title` and `role` as other spellings, and fills a missing id', () => {
    const other = parseClaudeExport(JSON.stringify([{ title: 'Other spelling', messages: [{ role: 'user', text: 'Hello', timestamp: 1767225600000 }] }]));
    expect(other).toEqual({ ok: true, conversations: [{ id: 'conversation-1', title: 'Other spelling', lastActiveAt: '2026-01-01T00:00:00.000Z', messages: [{ role: 'user', text: 'Hello', at: '2026-01-01T00:00:00.000Z' }] }] });
  });

  it('says plainly when a file is not an export', () => {
    for (const text of ['not json', '{"conversations": []}', '"text"', '[1, 2, 3]', '[{"uuid": "x", "name": "no messages"}]', 'null']) {
      expect(parseClaudeExport(text)).toEqual({ ok: false, reason: NOT_AN_EXPORT });
    }
    expect(parseClaudeExport('[]')).toEqual({ ok: true, conversations: [] });
  });
});
