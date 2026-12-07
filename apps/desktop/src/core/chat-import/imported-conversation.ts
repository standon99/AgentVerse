import type { ImportOrigin, JournalEntry, SharedContextNote } from '@agent-village/protocol';
import { briefingNote } from '../briefing-note.js';

/** One turn of an imported conversation: something the user wrote or the assistant answered in text. */
export interface ImportedMessage {
  readonly role: 'user' | 'assistant';
  readonly text: string;
  /** ISO 8601, as the original conversation recorded it. */
  readonly at: string;
}

/** How many entries of an imported conversation the journal keeps: the most recent ones. */
export const MAX_IMPORTED_ENTRIES = 300;

/** The journal of an imported conversation: its most recent messages in their original order and times. */
export function importedJournal(messages: readonly ImportedMessage[], newId: () => string, limit = MAX_IMPORTED_ENTRIES): JournalEntry[] {
  return messages
    .filter((message) => message.text.trim().length > 0)
    .slice(-limit)
    .map((message) => ({ id: newId(), at: message.at, role: message.role, text: message.text.trim() }));
}

/**
 * The imported conversation's recent exchanges as a pending note, so the villager's first prompt
 * carries them. Made the same way as a note one villager shares with another; undefined when the
 * conversation has nothing the user said.
 */
export function importedNote(origin: { readonly fromId: string; readonly fromName: string }, title: string, journal: readonly JournalEntry[], sharedAt: string): SharedContextNote | undefined {
  const text = briefingNote(origin.fromName, journal);
  if (text === '') return undefined;
  return { fromId: origin.fromId, fromName: origin.fromName, title, text, sharedAt };
}

/** What is already in the village: every saved session id and import origin, living or archived. */
export interface KnownImports {
  readonly sessionIds: ReadonlySet<string>;
  readonly origins: ReadonlySet<string>;
}

/** Whether a conversation is already here: a villager holds its session, or was imported from it. */
export function isKnown(known: KnownImports, origin: ImportOrigin): boolean {
  return known.origins.has(originKey(origin)) || (origin.source === 'claude-code' && known.sessionIds.has(origin.id));
}

export function originKey(origin: ImportOrigin): string {
  return `${origin.source}:${origin.id}`;
}

/** A time as ISO 8601 when it parses, otherwise undefined. Accepts ISO strings and epoch milliseconds. */
export function isoTime(value: unknown): string | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const time = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}
