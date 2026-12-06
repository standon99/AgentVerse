import type { JournalEntry, VillagerView } from '@agent-village/protocol';

/**
 * Pure view-model for showing a villager's journal as a conversation. No DOM here, so it is unit
 * tested; the conversation view, the chat panel and the wake pop-up all render from it.
 */

/** One line of the conversation as the user sees it. */
export interface ChatMessage {
  readonly id: string;
  /** ISO 8601. */
  readonly at: string;
  readonly author: 'user' | 'villager' | 'note';
  /** Notes about failures are coloured so they are not missed among routine notes. */
  readonly tone: 'normal' | 'error';
  readonly text: string;
}

/**
 * Lines the app wrote for things that went wrong. The journal has no structured "kind" for notes,
 * so the reducer's fixed wording is matched; a missed match only loses the colour.
 */
const ERROR_NOTE = /^(Error \(|The turn failed|Could not start)/;

/**
 * Older versions journalled every request as well as its outcome; the outcome line says the
 * same thing, so the request line is hidden from the conversation.
 */
const LEGACY_REQUEST_NOTE = /^Asks permission: /;

/** Whether a journal entry is shown as a message. Status lines were transient work notes. */
export function isConversational(entry: JournalEntry): boolean {
  if (entry.role === 'status') {
    // Journals written before status lines became transient still contain them.
    return false;
  }
  return !(entry.role === 'system' && LEGACY_REQUEST_NOTE.test(entry.text));
}

export function toChatMessage(entry: JournalEntry): ChatMessage {
  const author = entry.role === 'user' ? 'user' : entry.role === 'assistant' ? 'villager' : 'note';
  const tone = author === 'note' && ERROR_NOTE.test(entry.text) ? 'error' : 'normal';
  return { id: entry.id, at: entry.at, author, tone, text: entry.text };
}

/** The conversational entries of a journal, oldest first, optionally only the last `limit`. */
export function chatMessages(journal: readonly JournalEntry[], limit?: number): ChatMessage[] {
  const messages = journal.filter(isConversational).map(toChatMessage);
  return limit === undefined ? messages : messages.slice(Math.max(0, messages.length - limit));
}

/**
 * The text to show for a fresh result: what the villager said since the last prompt, or else
 * the last note (for example why the turn failed).
 */
export function latestResult(view: VillagerView): string {
  const lastPrompt = view.journal.findLastIndex((entry) => entry.role === 'user');
  const sinceLastPrompt = view.journal.slice(lastPrompt + 1).reverse();
  const reply = sinceLastPrompt.find((entry) => entry.role === 'assistant') ?? sinceLastPrompt.find((entry) => entry.role === 'system');
  return reply?.text ?? 'Finished.';
}

export interface ScrollMetrics {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

/** Within this many pixels of the bottom counts as "reading the newest message". */
export const FOLLOW_THRESHOLD_PX = 24;

/**
 * True when a scroller is at (or within a few pixels of) its end. Used to decide whether new
 * text should pull the view down, or leave a user who scrolled up to read where they are.
 */
export function isAtEnd(metrics: ScrollMetrics, threshold = FOLLOW_THRESHOLD_PX): boolean {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <= threshold;
}
