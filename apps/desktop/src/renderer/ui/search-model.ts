import type { VillagerId, VillagerView } from '@agent-village/protocol';
import { isConversational } from './conversation-model.js';

export const SEARCH_DELAY_MS = 150;
export const SEARCH_ROW_LIMIT = 8;

export interface MatchRange {
  readonly start: number;
  readonly end: number;
}

interface MarkedText {
  readonly text: string;
  readonly range: MatchRange;
}

interface ChatMatch extends MarkedText {
  readonly messageId: string;
  readonly messageRange: MatchRange;
}

export interface SearchResult {
  readonly id: VillagerId;
  readonly name: string;
  readonly nameRange: MatchRange | undefined;
  readonly title: MarkedText | undefined;
  readonly messageCount: number;
  readonly chat: ChatMatch | undefined;
}

export function normalizeSearch(text: string): string {
  return text.normalize('NFD').toLowerCase().replace(/[\p{M}]/gu, '').replaceAll('ς', 'σ');
}

/** Maps a match back to the original UTF-16 offsets, including any combining marks. */
export function searchRange(text: string, query: string): MatchRange | undefined {
  const index = query ? normalizeSearch(text).indexOf(query) : -1;
  if (index < 0) return undefined;
  if (/^[\x00-\x7f]*$/.test(text)) return { start: index, end: index + query.length };

  let offset = 0;
  let normalizedOffset = 0;
  let start = 0;
  let end = 0;
  for (const character of text) {
    const length = normalizeSearch(character).length;
    if (length && normalizedOffset >= index + query.length) break;
    if (normalizedOffset + length <= index) start = offset + character.length;
    normalizedOffset += length;
    offset += character.length;
    end = offset;
  }
  return { start, end };
}

/** Cuts around the match without cutting through a Unicode code point. */
export function searchSnippet(text: string, range: MatchRange, width = 60): MarkedText {
  const context = Math.max(0, width - (range.end - range.start));
  let start = Math.max(0, Math.min(range.start - Math.floor(context / 4), text.length - width));
  let end = Math.min(text.length, Math.max(start + width, range.end));
  if (isLowSurrogate(text.charCodeAt(start))) start--;
  if (isLowSurrogate(text.charCodeAt(end))) end++;
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return {
    text: prefix + text.slice(start, end).replace(/\s/g, ' ') + suffix,
    range: { start: range.start - start + prefix.length, end: range.end - start + prefix.length },
  };
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

export function rankSearchResults(a: SearchResult, b: SearchResult): number {
  const identityMatch = (result: SearchResult): number => Number(!!(result.nameRange || result.title));
  return identityMatch(b) - identityMatch(a) || b.messageCount - a.messageCount ||
    a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}

/** Yields between batches so even a large journal can be searched without blocking input. */
export function* searchVillage(villagers: readonly VillagerView[], query: string): Generator<void, SearchResult[]> {
  if ([...query].length < 2) return [];
  const results: SearchResult[] = [];
  let scanned = 0;
  for (const { profile, journal } of villagers) {
    const nameRange = searchRange(profile.name, query);
    const titleText = profile.chatTitle?.text;
    const titleRange = titleText ? searchRange(titleText, query) : undefined;
    const title = titleText && titleRange ? { text: titleText, range: titleRange } : undefined;
    let messageCount = 0;
    let chat: ChatMatch | undefined;
    for (const message of journal) {
      if (isConversational(message) && normalizeSearch(message.text).includes(query)) {
        messageCount++;
        if (!chat) {
          const messageRange = searchRange(message.text, query);
          if (messageRange) chat = { ...searchSnippet(message.text, messageRange), messageId: message.id, messageRange };
        }
      }
      if (++scanned % 32 === 0) yield;
    }
    if (nameRange || title || messageCount) results.push({ id: profile.id, name: profile.name, nameRange, title, messageCount, chat });
  }
  return results.sort(rankSearchResults);
}

export function planSearch(value: string, now: number): { query: string; due: number } | undefined {
  const query = normalizeSearch(value.trim());
  return [...query].length >= 2 ? { query, due: now + SEARCH_DELAY_MS } : undefined;
}

export function searchKey(key: string, active: number, count: number):
  { action: 'move' | 'pick'; index: number } | { action: 'clear' } | undefined {
  if (key === 'Escape') return { action: 'clear' };
  if (!count) return undefined;
  if (key === 'Enter') return { action: 'pick', index: Math.max(0, active) };
  if (key === 'ArrowDown') return { action: 'move', index: (active + 1) % count };
  if (key === 'ArrowUp') return { action: 'move', index: (active < 0 ? count - 1 : (active + count - 1) % count) };
  return undefined;
}
