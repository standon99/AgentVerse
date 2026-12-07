import { LIBRARY_CONTEXT_PREFIX } from './library.js';

/**
 * Sharing context between villagers: what one villager tells another travels as a short briefing
 * note, kept with the listener until its next prompt. Types and the one shared piece of wording
 * live here so the core, the view and the simulated agents agree on them.
 */

/** A briefing note a villager has received and not yet used. Saved with the listener's profile. */
export interface SharedContextNote {
  /** The villager who told it. A newer note from the same teller replaces this one. */
  readonly fromId: string;
  /** The teller's name when it shared, so the view can say "Has context from Mia" without a lookup. */
  readonly fromName: string;
  /** A short description of the teller's conversation: its first prompt, shortened. */
  readonly title: string;
  /** The briefing note itself: plain text made from the teller's journal. */
  readonly text: string;
  /** ISO 8601. */
  readonly sharedAt: string;
}

/** The answer to "share context": it went through, or why it did not. */
export type ShareContextReply = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** Names as a phrase: "Mia", "Mia and Otto", "Mia, Otto and Bram". */
export function namesPhrase(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The line that ends the shared notes in a composed prompt and starts what the user typed. */
export const USER_MESSAGE_LABEL = "The user's message:";

/** How a composed prompt begins when it carries shared notes. */
export const SHARED_CONTEXT_PREFIX = 'Context shared by ';

/**
 * The part of a prompt the user actually typed. A prompt with shared notes puts them before a
 * `USER_MESSAGE_LABEL` line; this gives back what follows it, and any other prompt unchanged. The
 * simulated agents use it so their replies answer the user, not the notes' wording.
 */
export function userMessageOf(prompt: string): string {
  // A turn's library block also comes before the user's message.
  if (!prompt.startsWith(SHARED_CONTEXT_PREFIX) && !prompt.startsWith(LIBRARY_CONTEXT_PREFIX)) {
    return prompt;
  }
  const marker = `\n${USER_MESSAGE_LABEL}\n`;
  const at = prompt.lastIndexOf(marker);
  return at === -1 ? prompt : prompt.slice(at + marker.length);
}
