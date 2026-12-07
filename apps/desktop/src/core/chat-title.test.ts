import { describe, expect, it } from 'vitest';
import type { JournalEntry } from '@agent-village/protocol';
import { automaticChatTitle, CHAT_TITLE_LENGTH, chatTitleFromPrompt, cleanManualChatTitle } from './chat-title.js';

describe('chatTitleFromPrompt', () => {
  it('takes the first sentence, without its full stop', () => {
    expect(chatTitleFromPrompt('Fix the login bug. Then run the tests and tell me.')).toBe('Fix the login bug');
    expect(chatTitleFromPrompt('Why does the build fail? It worked yesterday.')).toBe('Why does the build fail?');
  });

  it('takes the first line, and keeps dots that do not end a sentence', () => {
    expect(chatTitleFromPrompt('Rename config.ts to settings.ts\nand update every import')).toBe('Rename config.ts to settings.ts');
    expect(chatTitleFromPrompt('Bump the version to 1.5 please')).toBe('Bump the version to 1.5 please');
  });

  it('collapses whitespace and skips leading blank lines', () => {
    expect(chatTitleFromPrompt('\n\n   Summarise   the\tproject    notes  ')).toBe('Summarise the project notes');
  });

  it('cuts a long title at a word boundary and ends it with an ellipsis', () => {
    const title = chatTitleFromPrompt('Please read every file in the workspace and write a summary of what each one does');
    expect(title).toBe('Please read every file in the workspace and…');
    expect(title!.length).toBeLessThanOrEqual(CHAT_TITLE_LENGTH);
  });

  it('keeps a title of exactly the limit whole', () => {
    const exact = 'a'.repeat(10) + ' ' + 'b'.repeat(CHAT_TITLE_LENGTH - 11);
    expect(exact).toHaveLength(CHAT_TITLE_LENGTH);
    expect(chatTitleFromPrompt(exact)).toBe(exact);
  });

  it('cuts one very long word where it must', () => {
    const title = chatTitleFromPrompt('x'.repeat(100));
    expect(title).toBe(`${'x'.repeat(CHAT_TITLE_LENGTH - 1)}…`);
  });

  it('drops trailing punctuation before the ellipsis', () => {
    expect(chatTitleFromPrompt('Look at these, those, and all of the other things, then fix them', 22)).toBe('Look at these…');
  });

  it('has no title for an empty prompt', () => {
    expect(chatTitleFromPrompt('')).toBeUndefined();
    expect(chatTitleFromPrompt('   \n\t ')).toBeUndefined();
    expect(chatTitleFromPrompt('...')).toBeUndefined();
  });
});

describe('automaticChatTitle', () => {
  const entry = (role: JournalEntry['role'], text: string): JournalEntry => ({ id: text, at: '2026-12-06T10:00:00Z', role, text });

  it('comes from the first prompt, not the replies or later prompts', () => {
    const journal = [entry('system', 'Woke up.'), entry('user', 'Tidy the notes. Please.'), entry('assistant', 'Done.'), entry('user', 'Now the tests')];
    expect(automaticChatTitle(journal)).toEqual({ text: 'Tidy the notes', source: 'automatic' });
  });

  it('is undefined when nobody has written yet', () => {
    expect(automaticChatTitle([])).toBeUndefined();
    expect(automaticChatTitle([entry('assistant', 'Hello')])).toBeUndefined();
  });
});

describe('cleanManualChatTitle', () => {
  it('collapses whitespace, caps the length, and leaves empty text empty', () => {
    expect(cleanManualChatTitle('  The   big  refactor ')).toBe('The big refactor');
    expect(cleanManualChatTitle('   ')).toBe('');
    expect(cleanManualChatTitle('y'.repeat(200))).toHaveLength(80);
  });
});
