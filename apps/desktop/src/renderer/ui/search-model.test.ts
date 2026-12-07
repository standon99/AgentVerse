import type { JournalEntry, VillagerView } from '@agent-village/protocol';
import { describe, expect, it } from 'vitest';
import { normalizeSearch, planSearch, searchKey, searchRange, searchSnippet, searchVillage } from './search-model.js';

function villager(name: string, messages: [JournalEntry['role'], string][] = [], title?: string): VillagerView {
  return {
    profile: {
      id: name, name, providerId: 'simulated', model: 'm', trust: 'ask-risky', workspaceDir: '/w', createdAt: '', lastActiveAt: '',
      ...(title ? { chatTitle: { text: title, source: 'manual' } } : {}),
    },
    activity: 'idle',
    journal: messages.map(([role, text], index) => ({ role, text, id: String(index), at: '' })),
  };
}

function resultsFor(villagers: readonly VillagerView[], query: string) {
  const search = searchVillage(villagers, normalizeSearch(query));
  let step = search.next();
  while (!step.done) step = search.next();
  return step.value;
}

describe('village search', () => {
  it('ignores accents and case while finding the original marked letters', () => {
    const text = '🌿 CAFE\u0301 à côté';
    expect(normalizeSearch(text)).toBe('🌿 cafe a cote');
    expect(searchRange(text, 'cafe')).toEqual({ start: 3, end: 8 });
    expect(searchRange(text, 'cote')).toEqual({ start: 11, end: 15 });
    expect(searchRange('Café', 'tea')).toBeUndefined();
    expect(resultsFor([villager('Café')], 'c')).toEqual([]);
  });

  it('cuts around the first match and preserves whole surrogate pairs', () => {
    const text = '🌳🌳🌳🌳KEY🌿🌿🌿🌿';
    const snippet = searchSnippet(text, { start: 8, end: 11 }, 8);
    expect(snippet.text).toBe('…🌳KEY🌿🌿…');
    expect(snippet.text.slice(snippet.range.start, snippet.range.end)).toBe('KEY');
    expect(searchSnippet('KEY', { start: 0, end: 3 }).text).toBe('KEY');
    expect(searchSnippet('KEY followed by more', { start: 0, end: 3 }, 5).text).toBe('KEY f…');
    expect(searchSnippet('ending in KEY', { start: 10, end: 13 }, 5).text).toBe('…n KEY');
  });

  it('ranks name and title matches first, then by message count and name', () => {
    const results = resultsFor([
      villager('Zoe', [['assistant', 'Release']]),
      villager('Moss', [['user', 'Release release'], ['assistant', 'Release'], ['status', 'release']]),
      villager('Pip', [], 'Rélease plans'),
      villager('Release keeper', [['user', 'release']]),
      villager('Ada', [['user', 'Release'], ['system', 'Asks permission: release']]),
      villager('No match', [['status', 'release']]),
    ], 'RELEASE');
    expect(results.map(({ name, messageCount }) => [name, messageCount])).toEqual([
      ['Release keeper', 1], ['Pip', 0], ['Moss', 2], ['Ada', 1], ['Zoe', 1],
    ]);
    expect(results[1]?.title?.range).toEqual({ start: 0, end: 7 });
    expect(results[2]?.chat).toMatchObject({ messageId: '0', text: 'Release release', messageRange: { start: 0, end: 7 } });
  });

  it('searches whole long journals for every villager', () => {
    const history: [JournalEntry['role'], string][] = Array.from({ length: 200 }, () => ['assistant', 'An ordinary village conversation. '.repeat(30)]);
    history[199] = ['user', 'A final mention of the sàffron.'];
    const villagers = Array.from({ length: 50 }, (_, index) => villager(`Villager ${index}`, history));
    const results = resultsFor(villagers, 'saffron');
    expect(results).toHaveLength(50);
    expect(results.every((result) => result.messageCount === 1 && result.chat?.messageId === '199')).toBe(true);
  });
});

describe('search dropdown input', () => {
  it('starts at two characters and resets the debounce deadline when typing', () => {
    expect(planSearch(' é ', 0)).toBeUndefined();
    expect(planSearch(' él ', 10)).toEqual({ query: 'el', due: 160 });
    expect(planSearch(' élm ', 80)).toEqual({ query: 'elm', due: 230 });
    expect(planSearch('', 90)).toBeUndefined();
  });

  it('wraps through rows, picks the active or first row, and clears even when empty', () => {
    expect(searchKey('ArrowDown', -1, 8)).toEqual({ action: 'move', index: 0 });
    expect(searchKey('ArrowDown', 7, 8)).toEqual({ action: 'move', index: 0 });
    expect(searchKey('ArrowUp', -1, 8)).toEqual({ action: 'move', index: 7 });
    expect(searchKey('ArrowUp', 0, 8)).toEqual({ action: 'move', index: 7 });
    expect(searchKey('Enter', 3, 8)).toEqual({ action: 'pick', index: 3 });
    expect(searchKey('Enter', -1, 8)).toEqual({ action: 'pick', index: 0 });
    expect(searchKey('Enter', -1, 0)).toBeUndefined();
    expect(searchKey('Escape', -1, 0)).toEqual({ action: 'clear' });
  });
});
