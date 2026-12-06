import type { JournalEntry } from '@agent-village/protocol';

/** How big a briefing note may be. */
export interface BriefingLimits {
  /** The whole note, labels included. It is never longer than this. */
  readonly maxCharacters: number;
  /** One prompt, the first included. A long prompt is cut at a sentence, like a long answer. */
  readonly maxPromptCharacters: number;
}

/** About two thousand characters is a few paragraphs: enough to brief someone without flooding their next prompt. */
export const BRIEFING_LIMITS: BriefingLimits = { maxCharacters: 2000, maxPromptCharacters: 300 };

/** The longest a conversation's short description (the first prompt, shortened) gets. */
export const TITLE_CHARACTERS = 60;

const ELLIPSIS = '…';

/** One turn of a conversation: what the user asked and what the villager finally answered. */
export interface Exchange {
  readonly prompt: string;
  /** Undefined while the turn is unanswered, or when it ended without an answer. */
  readonly answer: string | undefined;
}

/**
 * The user's prompts and the villager's answers from a journal, as turns. A turn's answer is the
 * last thing the villager said before the user's next prompt (a turn can say several things
 * along the way; the last is where it ended up). Permission outcomes, interruptions, errors and
 * app-made lines are not part of either, so they never appear.
 */
export function exchangesOf(journal: readonly JournalEntry[]): readonly Exchange[] {
  const exchanges: { prompt: string; answer: string | undefined }[] = [];
  for (const entry of journal) {
    if (entry.role === 'user') {
      exchanges.push({ prompt: entry.text, answer: undefined });
    } else if (entry.role === 'assistant') {
      const current = exchanges.at(-1);
      if (current) current.answer = entry.text;
    }
  }
  return exchanges;
}

/** Whether a journal holds any conversation to tell: at least one prompt from the user. */
export function hasConversation(journal: readonly JournalEntry[]): boolean {
  return journal.some((entry) => entry.role === 'user');
}

/** A short description of a conversation: its first prompt on one line, shortened. Empty when there is none. */
export function conversationTitle(journal: readonly JournalEntry[]): string {
  const first = journal.find((entry) => entry.role === 'user');
  if (!first) return '';
  const line = first.text.replace(/\s+/g, ' ').trim();
  return line.length > TITLE_CHARACTERS ? `${line.slice(0, TITLE_CHARACTERS - 1).trimEnd()}${ELLIPSIS}` : line;
}

/**
 * A plain-text briefing from one villager's saved conversation, for another to read: the first
 * prompt, then the most recent exchanges with the newest last, each as the user's prompt and the
 * villager's final answer. Tool activity, permission requests and status lines are left out;
 * only what the user typed and what the villager answered goes in. Empty when nobody has spoken.
 *
 * To stay within the limit, older exchanges are dropped first (the first prompt always stays);
 * when even the newest exchange alone is too long, its answer is cut at a sentence boundary
 * and ends in an ellipsis.
 */
export function briefingNote(tellerName: string, journal: readonly JournalEntry[], limits: BriefingLimits = BRIEFING_LIMITS): string {
  const exchanges = exchangesOf(journal).map((exchange) => ({ ...exchange, prompt: cutAtSentence(exchange.prompt, limits.maxPromptCharacters) }));
  if (exchanges.length === 0) return '';

  // Drop the oldest exchange while the note is too long, but never the newest.
  let oldestKept = 0;
  while (oldestKept < exchanges.length - 1 && render(tellerName, exchanges, oldestKept).length > limits.maxCharacters) {
    oldestKept++;
  }
  let note = render(tellerName, exchanges, oldestKept);
  if (note.length > limits.maxCharacters) {
    // Only the newest exchange is left: shorten its answer by exactly what is over.
    const newest = exchanges[exchanges.length - 1];
    const answer = newest?.answer;
    if (newest && answer !== undefined) {
      const shortened = cutAtSentence(answer, answer.length - (note.length - limits.maxCharacters));
      const trimmed = [...exchanges.slice(0, -1), { ...newest, answer: shortened === '' ? undefined : shortened }];
      note = render(tellerName, trimmed, oldestKept);
    }
  }
  // Unreachable with sensible limits (the first prompt and one prompt are each capped); a last guard for odd ones.
  return note.length > limits.maxCharacters ? cutAtSentence(note, limits.maxCharacters) : note;
}

/** Lays the note out: heading, the first prompt when the list below does not start with it, then the kept exchanges. */
function render(tellerName: string, exchanges: readonly Exchange[], oldestKept: number): string {
  const blocks = [`Briefing from ${tellerName}'s conversation.`];
  const first = exchanges[0];
  if (oldestKept > 0 && first) {
    blocks.push(`First prompt:\nUser: ${first.prompt}`);
  }
  const recent = exchanges
    .slice(oldestKept)
    .map((exchange) => `User: ${exchange.prompt}${exchange.answer === undefined ? '' : `\n${tellerName}: ${exchange.answer}`}`)
    .join('\n\n');
  blocks.push(`Recent exchanges, newest last:\n${recent}`);
  return blocks.join('\n\n');
}

/**
 * Shortens text to at most `max` characters, ellipsis included. Cuts after the last whole
 * sentence that fits, if that keeps at least half the room; otherwise at a word. Text that
 * already fits comes back trimmed and untouched.
 */
export function cutAtSentence(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  if (max <= ELLIPSIS.length) return '';

  const sentenceEnd = lastSentenceEnd(trimmed, max - 2);
  if (sentenceEnd >= max / 2) {
    return `${trimmed.slice(0, sentenceEnd)} ${ELLIPSIS}`;
  }
  const room = max - ELLIPSIS.length;
  const window = trimmed.slice(0, room);
  let body = window;
  if (!/\s/.test(trimmed[room] ?? '')) {
    // The cut would land inside a word: back up to the space before it, if that is not too far back.
    const space = window.search(/\s\S*$/);
    if (space > max / 2) body = window.slice(0, space);
  }
  return `${body.trimEnd()}${ELLIPSIS}`;
}

/** Where the last sentence ending within the first `room` characters stops (exclusive), or -1. */
function lastSentenceEnd(text: string, room: number): number {
  let end = -1;
  // One character past the room, so an ending right at the edge can see the space after it.
  for (const match of text.slice(0, room + 1).matchAll(/[.!?]+["')\]]*(?=\s)/g)) {
    const stop = (match.index ?? 0) + match[0].length;
    if (stop <= room) end = stop;
  }
  return end;
}
