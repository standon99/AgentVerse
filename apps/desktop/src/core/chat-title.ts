import type { ChatTitle, JournalEntry } from '@agent-village/protocol';

/** Longest automatic chat title, ellipsis included. */
export const CHAT_TITLE_LENGTH = 48;
/** Longest chat title the user may type. */
export const MANUAL_CHAT_TITLE_LENGTH = 80;

/**
 * A short title for a conversation from its first prompt: the first line, cut at the end of its
 * first sentence, with whitespace collapsed. Too long, it is cut at a word boundary and ends in
 * an ellipsis. A full stop at the end is dropped; a question or exclamation mark is kept. Undefined
 * for a prompt with no text.
 */
export function chatTitleFromPrompt(prompt: string, maxLength = CHAT_TITLE_LENGTH): string | undefined {
  const firstLine = prompt.trim().split(/\r?\n/)[0] ?? '';
  const sentence = firstLine.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? firstLine;
  const text = sentence.replace(/\s+/g, ' ').trim().replace(/\.+$/, '').trim();
  if (text.length === 0) return undefined;
  if (text.length <= maxLength) return text;
  const room = text.slice(0, maxLength - 1);
  const lastSpace = room.lastIndexOf(' ');
  // A single very long word is cut where it must be; otherwise at the last whole word.
  const cut = lastSpace > 0 ? room.slice(0, lastSpace) : room;
  return `${cut.replace(/[\s,;:.!?-]+$/, '')}…`;
}

/** The automatic title of a conversation: from its first prompt, or undefined when nobody has written yet. */
export function automaticChatTitle(journal: readonly JournalEntry[]): ChatTitle | undefined {
  const first = journal.find((entry) => entry.role === 'user');
  const text = first ? chatTitleFromPrompt(first.text) : undefined;
  return text === undefined ? undefined : { text, source: 'automatic' };
}

/** Cleans a title the user typed: whitespace collapsed and capped. Empty means "back to automatic". */
export function cleanManualChatTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > MANUAL_CHAT_TITLE_LENGTH ? `${clean.slice(0, MANUAL_CHAT_TITLE_LENGTH - 1).trimEnd()}…` : clean;
}
