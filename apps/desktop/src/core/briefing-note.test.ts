import { describe, expect, it } from 'vitest';
import type { JournalEntry } from '@agent-village/protocol';
import { BRIEFING_LIMITS, briefingNote, conversationTitle, cutAtSentence, exchangesOf, hasConversation } from './briefing-note.js';

let counter = 0;
function entry(role: JournalEntry['role'], text: string): JournalEntry {
  counter++;
  return { id: `e${counter}`, at: '2026-12-06T10:00:00.000Z', role, text };
}
const user = (text: string): JournalEntry => entry('user', text);
const said = (text: string): JournalEntry => entry('assistant', text);

/** `count` exchanges whose prompts and answers are numbered, so a test can tell which survived. */
function conversation(count: number, answer = (n: number): string => `Answer number ${n}.`): JournalEntry[] {
  return Array.from({ length: count }, (_, i) => [user(`Prompt number ${i + 1}`), said(answer(i + 1))]).flat();
}

describe('exchangesOf', () => {
  it('pairs each prompt with the last thing said before the next prompt, and nothing else', () => {
    const journal = [
      user('first'),
      said('thinking out loud'),
      entry('system', 'Allowed automatically: Run: npm test'),
      entry('status', 'Reading files'),
      said('the real answer'),
      user('second'),
      entry('system', 'Interrupted.'),
    ];
    expect(exchangesOf(journal)).toEqual([
      { prompt: 'first', answer: 'the real answer' },
      { prompt: 'second', answer: undefined },
    ]);
  });

  it('ignores anything said before the first prompt', () => {
    expect(exchangesOf([said('hello?'), user('hi'), said('hello')])).toEqual([{ prompt: 'hi', answer: 'hello' }]);
  });
});

describe('hasConversation and conversationTitle', () => {
  it('need a prompt from the user: app lines and answers alone are not a conversation', () => {
    expect(hasConversation([])).toBe(false);
    expect(hasConversation([entry('system', 'Mia shared their context with Bram'), said('hi')])).toBe(false);
    expect(hasConversation([user('hi')])).toBe(true);
  });

  it('describe a conversation by its first prompt on one line, shortened', () => {
    expect(conversationTitle([entry('system', 'x'), user('  Plan the\n  fence  '), user('later')])).toBe('Plan the fence');
    const title = conversationTitle([user('word '.repeat(40))]);
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title.endsWith('…')).toBe(true);
    expect(conversationTitle([said('only an answer')])).toBe('');
  });
});

describe('briefingNote', () => {
  it('is empty when the user has said nothing', () => {
    expect(briefingNote('Mia', [])).toBe('');
    expect(briefingNote('Mia', [said('hello'), entry('system', 'Interrupted.')])).toBe('');
  });

  it('labels the first prompt and the recent exchanges, newest last', () => {
    const note = briefingNote('Mia', conversation(2));
    expect(note).toContain("Mia's conversation");
    expect(note.indexOf('Prompt number 1')).toBeLessThan(note.indexOf('Answer number 1.'));
    expect(note.indexOf('Answer number 1.')).toBeLessThan(note.indexOf('Prompt number 2'));
    expect(note.indexOf('Prompt number 2')).toBeLessThan(note.indexOf('Answer number 2.'));
    expect(note).toContain('User: Prompt number 2\nMia: Answer number 2.');
  });

  it('says a prompt once when the first one is also among the recent exchanges', () => {
    const note = briefingNote('Mia', conversation(2));
    expect(note.split('Prompt number 1')).toHaveLength(2);
    expect(note).not.toContain('First prompt:');
  });

  it('keeps the first prompt even when older exchanges are dropped, and drops the oldest first', () => {
    const long = (n: number): string => `Answer ${n} says ${'something quite long and detailed. '.repeat(18)}`;
    const note = briefingNote('Mia', conversation(10, long), { maxCharacters: 2000, maxPromptCharacters: 300 });
    expect(note.length).toBeLessThanOrEqual(2000);
    expect(note).toContain('First prompt:\nUser: Prompt number 1');
    // The newest survive, the middle ones were dropped, and what is left is in order.
    expect(note).toContain('Prompt number 10');
    expect(note).not.toContain('Prompt number 2\n');
    expect(note).not.toContain('Prompt number 3\n');
    const kept = [...note.matchAll(/User: Prompt number (\d+)/g)].map((m) => Number(m[1]));
    expect(kept[0]).toBe(1);
    expect(kept.slice(1)).toEqual([...kept.slice(1)].sort((a, b) => a - b));
    expect(kept.at(-1)).toBe(10);
    expect(kept.length).toBeLessThan(10);
  });

  it('keeps every exchange when they fit', () => {
    const note = briefingNote('Mia', conversation(4));
    for (let n = 1; n <= 4; n++) expect(note).toContain(`Answer number ${n}.`);
  });

  it('stays within about two thousand characters whatever the journal holds', () => {
    const huge = 'A very long sentence goes here and says little. '.repeat(400);
    const note = briefingNote('Mia', [...conversation(5, () => huge), user(huge)]);
    expect(note.length).toBeLessThanOrEqual(BRIEFING_LIMITS.maxCharacters);
    expect(BRIEFING_LIMITS.maxCharacters).toBe(2000);
    // Even the huge prompts are shortened, so the first prompt is there but cut.
    expect(note).toContain('First prompt:');
  });

  it('cuts a too-long newest answer at a sentence boundary and ends it with an ellipsis', () => {
    const answer = `${'This is a complete sentence about the fence. '.repeat(80)}`;
    const note = briefingNote('Mia', [user('Fix the fence'), said(answer)], { maxCharacters: 500, maxPromptCharacters: 100 });
    expect(note.length).toBeLessThanOrEqual(500);
    expect(note.endsWith('fence. …')).toBe(true);
    expect(note).toContain('User: Fix the fence');
  });

  it('keeps a single exchange whole when it fits, answer untouched', () => {
    const note = briefingNote('Mia', [user('Fix the fence'), said('Done. The fence is up.')]);
    expect(note).toContain('Mia: Done. The fence is up.');
    expect(note).not.toContain('…');
  });

  it('leaves out tool activity, permission outcomes, status lines and the app\'s own lines', () => {
    const journal = [
      user('Please run the tests'),
      entry('status', 'STATUSLINE Reading files in the workspace'),
      entry('system', 'SYSTEMLINE Allowed automatically: Run: npm test'),
      said('All green.'),
      entry('system', 'SYSTEMLINE Mia shared their context with Bram'),
      entry('system', 'SYSTEMLINE The turn failed: boom'),
    ];
    const note = briefingNote('Mia', journal);
    expect(note).toContain('Please run the tests');
    expect(note).toContain('All green.');
    expect(note).not.toContain('STATUSLINE');
    expect(note).not.toContain('SYSTEMLINE');
  });

  it('puts in what was typed and answered and nothing else: no ids, times or roles of other entries', () => {
    const note = briefingNote('Mia', [user('hello'), said('hi there')]);
    expect(note).toBe("Briefing from Mia's conversation.\n\nRecent exchanges, newest last:\nUser: hello\nMia: hi there");
  });

  it('names an unanswered newest prompt without inventing an answer', () => {
    const note = briefingNote('Mia', [user('one'), said('first answer'), user('two')]);
    expect(note.endsWith('User: two')).toBe(true);
  });
});

describe('cutAtSentence', () => {
  it('returns text that fits, trimmed', () => {
    expect(cutAtSentence('  Short one.  ', 50)).toBe('Short one.');
  });

  it('cuts after the last whole sentence that fits and adds an ellipsis, within the limit', () => {
    const text = 'First sentence here. Second sentence follows it. Third sentence is the one that will not fit at all.';
    const cut = cutAtSentence(text, 60);
    expect(cut).toBe('First sentence here. Second sentence follows it. …');
    expect(cut.length).toBeLessThanOrEqual(60);
  });

  it('falls back to a word boundary when no sentence ends in the first half', () => {
    const cut = cutAtSentence('A short start. then a very long run on part without any full stop for a long time indeed', 40);
    expect(cut.length).toBeLessThanOrEqual(40);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut).not.toMatch(/\s…$/);
    expect(cut).toMatch(/[a-z]…$/);
  });

  it('cuts a single unbroken word at the limit', () => {
    const cut = cutAtSentence('x'.repeat(100), 20);
    expect(cut).toBe(`${'x'.repeat(19)}…`);
  });

  it('gives nothing when not even an ellipsis fits', () => {
    expect(cutAtSentence('long enough text', 1)).toBe('');
    expect(cutAtSentence('long enough text', 0)).toBe('');
  });
});
