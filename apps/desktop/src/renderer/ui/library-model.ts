import { namesPhrase, type LibraryFact, type LibraryView, type ProviderId } from '@agentverse/protocol';

/** What the library panel shows when there is nothing to list. */
export const EMPTY_LIBRARY = "No facts yet. Turn on Share library facts in a villager's chat.";
export const BUILD_FIRST = 'Build a library first.';

/** Facts holding every word typed in the search field, in their text or their author's name; newest first as given. */
export function filterFacts(facts: readonly LibraryFact[], query: string): LibraryFact[] {
  const words = query.toLowerCase().split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) return [...facts];
  return facts.filter((fact) => {
    const haystack = `${fact.text} ${fact.authorName}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/** "12 of 200". */
export function countText(view: Pick<LibraryView, 'facts' | 'capacity'>): string {
  return `${view.facts.length} of ${view.capacity}`;
}

/** The line shown in place of the list when it is empty. */
export function emptyText(view: Pick<LibraryView, 'facts'>, query: string): string {
  return view.facts.length === 0 ? EMPTY_LIBRARY : `No facts match “${query.trim()}”.`;
}

/** Who reads and writes the library. */
export function sharersText(view: Pick<LibraryView, 'sharers'>): string {
  const names = view.sharers.map((sharer) => sharer.name);
  return names.length === 0 ? 'No villager shares the library yet.' : `Shared by ${namesPhrase(names)}.`;
}

/** Who wrote a fact and when, under its text. */
export function factByline(fact: LibraryFact): string {
  const date = new Date(fact.createdAt);
  const when = Number.isNaN(date.getTime()) ? fact.createdAt : date.toLocaleDateString(undefined, { dateStyle: 'medium' });
  return `${fact.authorName} · ${when}`;
}

/** The "Share library facts" switch in a villager's chat, and the one line under it. */
export interface LibrarySwitchState {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly note: string;
}

/**
 * How the chat's switch looks for a villager. Without a library it is off and disabled. A local
 * model has no tool calls in this app, so it can read the library but not add to it.
 */
export function librarySwitchState(shares: boolean | undefined, libraryStands: boolean, provider: ProviderId): LibrarySwitchState {
  if (!libraryStands) return { checked: false, disabled: true, note: BUILD_FIRST };
  if (shares !== true) return { checked: false, disabled: false, note: 'Does not see the library.' };
  const note = provider === 'local' ? "This villager's model can read the library but not add to it." : 'Reads the village library and may add facts to it.';
  return { checked: true, disabled: false, note };
}
