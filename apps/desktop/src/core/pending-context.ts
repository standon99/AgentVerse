import { SHARED_CONTEXT_PREFIX, USER_MESSAGE_LABEL, type SharedContextNote, type VillagerProfile, type VillagerView } from '@agentverse/protocol';

/** The most notes a villager holds at once; a new one beyond this pushes the oldest out. */
export const MAX_PENDING_NOTES = 3;

/**
 * The notes a villager holds after receiving one: a newer note from the same teller replaces that
 * teller's older one, and the oldest notes go when there are more than `MAX_PENDING_NOTES`.
 * Oldest first, so the newest note is last.
 */
export function withNote(notes: readonly SharedContextNote[], note: SharedContextNote): readonly SharedContextNote[] {
  const others = notes.filter((existing) => existing.fromId !== note.fromId);
  return [...others, note].slice(-MAX_PENDING_NOTES);
}

/** The names of the villagers who told a villager something it has not used yet, oldest first. */
export function senderNames(notes: readonly SharedContextNote[]): string[] {
  return notes.map((note) => note.fromName);
}

/** The view field that says who a profile's pending context is from; nothing at all when there is none. */
export function contextFromField(profile: Pick<VillagerProfile, 'pendingContext'>): Pick<VillagerView, 'contextFrom'> {
  const notes = profile.pendingContext;
  return notes && notes.length > 0 ? { contextFrom: senderNames(notes) } : {};
}

/**
 * What the agent receives for the user's text: each pending note under a line saying who told it
 * and which conversation it comes from, then a `The user's message:` line and the text as typed.
 * With no notes, the text is returned as it is. The conversation journal never holds this
 * composed text, only what the user typed.
 *
 * @param library the village library's block (see library-context.ts), which goes first when given.
 */
export function composePrompt(notes: readonly SharedContextNote[], userText: string, library?: string): string {
  if (notes.length === 0 && library === undefined) return userText;
  const blocks = notes.map((note) => `${SHARED_CONTEXT_PREFIX}${note.fromName} (from their conversation "${note.title}"):\n${note.text}`);
  return `${[...(library !== undefined ? [library] : []), ...blocks].join('\n\n')}\n\n${USER_MESSAGE_LABEL}\n${userText}`;
}
