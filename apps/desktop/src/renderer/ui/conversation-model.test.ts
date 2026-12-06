import { describe, expect, it } from 'vitest';
import type { JournalEntry, VillagerView } from '@agent-village/protocol';
import { chatMessages, isAtEnd, latestResult } from './conversation-model.js';

const AT = '2026-12-05T10:00:00.000Z';
let n = 0;
function entry(role: JournalEntry['role'], text: string): JournalEntry {
  return { id: `e${++n}`, at: AT, role, text };
}

function viewWith(journal: JournalEntry[]): VillagerView {
  return {
    profile: { id: 'v', name: 'Pip', providerId: 'simulated', model: 'm', trust: 'ask-risky', workspaceDir: '/w', createdAt: AT, lastActiveAt: AT },
    activity: 'has-result',
    journal,
  };
}

describe('chatMessages', () => {
  it('maps roles to authors and hides stored status lines', () => {
    const messages = chatMessages([entry('user', 'Hi'), entry('status', 'Reading files'), entry('assistant', 'Hello'), entry('system', 'Allowed: Run: npm test')]);
    expect(messages.map((m) => [m.author, m.text])).toEqual([
      ['user', 'Hi'],
      ['villager', 'Hello'],
      ['note', 'Allowed: Run: npm test'],
    ]);
  });

  it('hides the request notes older versions wrote before each outcome', () => {
    const messages = chatMessages([entry('system', 'Asks permission: Run: npm test'), entry('system', 'Denied: Run: npm test')]);
    expect(messages.map((m) => m.text)).toEqual(['Denied: Run: npm test']);
  });

  it('marks failure notes as errors and routine notes as normal', () => {
    const tones = chatMessages([
      entry('system', 'Error (auth): bad key'),
      entry('system', 'The turn failed: boom'),
      entry('system', 'Could not start: no key'),
      entry('system', 'Interrupted.'),
    ]).map((m) => m.tone);
    expect(tones).toEqual(['error', 'error', 'error', 'normal']);
  });

  it('keeps only the newest messages when limited, counting messages not entries', () => {
    const journal = [entry('user', 'a'), entry('assistant', 'b'), entry('status', 's'), entry('user', 'c'), entry('assistant', 'd')];
    expect(chatMessages(journal, 3).map((m) => m.text)).toEqual(['b', 'c', 'd']);
    expect(chatMessages(journal, 10)).toHaveLength(4);
    expect(chatMessages(journal, 0)).toEqual([]);
  });
});

describe('latestResult', () => {
  it('is the last reply since the last prompt', () => {
    expect(latestResult(viewWith([entry('user', 'q1'), entry('assistant', 'old'), entry('user', 'q2'), entry('assistant', 'one'), entry('assistant', 'two')]))).toBe('two');
  });

  it('falls back to the last note when there is no reply', () => {
    expect(latestResult(viewWith([entry('user', 'q'), entry('system', 'The turn failed: boom')]))).toBe('The turn failed: boom');
  });

  it('says finished when nothing followed the prompt', () => {
    expect(latestResult(viewWith([entry('assistant', 'earlier'), entry('user', 'q')]))).toBe('Finished.');
  });
});

describe('isAtEnd', () => {
  it('is true at or near the bottom and false when scrolled up', () => {
    expect(isAtEnd({ scrollTop: 600, scrollHeight: 900, clientHeight: 300 })).toBe(true);
    expect(isAtEnd({ scrollTop: 580, scrollHeight: 900, clientHeight: 300 })).toBe(true);
    expect(isAtEnd({ scrollTop: 500, scrollHeight: 900, clientHeight: 300 })).toBe(false);
  });

  it('is true when the content does not overflow', () => {
    expect(isAtEnd({ scrollTop: 0, scrollHeight: 200, clientHeight: 300 })).toBe(true);
  });
});
