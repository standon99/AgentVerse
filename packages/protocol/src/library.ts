/**
 * The village library: one shared memory of short facts that villagers who "share library facts"
 * read at the start of each turn and may add to. It lives in the core and works only while a
 * library building stands in the village. Types and the shared wording live here so the core, the
 * agents and the view agree on them.
 */
import { USER_MESSAGE_LABEL } from './shared-context.js';
import type { VillagerId } from './villager.js';

/** One short note in the library. */
export interface LibraryFact {
  readonly id: string;
  /** Trimmed, one paragraph, 1 to `MAX_FACT_LENGTH` characters. */
  readonly text: string;
  /** The villager who wrote it, or `LIBRARY_OWNER_ID` for the user. */
  readonly authorId: string;
  /** The author's name when it was written ("You" for the user). */
  readonly authorName: string;
  /** ISO 8601. */
  readonly createdAt: string;
}

/** The most facts the library holds; a new one beyond this drops the oldest. */
export const MAX_LIBRARY_FACTS = 200;
/** The longest a fact may be, in characters. */
export const MAX_FACT_LENGTH = 400;
/** The author id of facts the user adds from the library panel. */
export const LIBRARY_OWNER_ID = 'owner';

/** What became of adding a fact. Refusals carry a sentence that can be shown or handed to an agent. */
export type LibraryAddResult =
  | { readonly status: 'added'; readonly fact: LibraryFact }
  | { readonly status: 'duplicate' }
  | { readonly status: 'refused'; readonly reason: string };

/** The library as the view shows it. */
export interface LibraryView {
  /** Whether a library building stands. Without one facts are kept but nobody reads or writes them. */
  readonly open: boolean;
  /** Newest first. */
  readonly facts: readonly LibraryFact[];
  readonly capacity: number;
  /** The villagers whose "Share library facts" switch is on, by name. */
  readonly sharers: readonly { readonly id: VillagerId; readonly name: string }[];
}

/** A push from the core: the library now, and who just added a fact, when a villager did. */
export interface LibraryUpdate {
  readonly view: LibraryView;
  readonly addedBy?: string;
}

export type LibraryCommand =
  | { readonly type: 'add'; readonly text: string }
  | { readonly type: 'remove'; readonly id: string }
  | { readonly type: 'clear' };

/** The answer to a library command: the library afterwards, and why an add was refused, if it was. */
export interface LibraryCommandReply {
  readonly view: LibraryView;
  readonly refusal?: string;
}

/** The library panel's door to the core. */
export interface LibraryBridge {
  getLibrary(): Promise<LibraryView>;
  libraryCommand(command: LibraryCommand): Promise<LibraryCommandReply>;
  onLibraryUpdate(listener: (update: LibraryUpdate) => void): () => void;
}

/**
 * How the agents package reaches the library: given on the runtime's options by the host, so the
 * agents never import the app. `enabledFor` is false when the villager's switch is off or no
 * library stands; then the agent gets no facts and no way to add any.
 */
export interface AgentLibraryAccess {
  enabledFor(villagerId: VillagerId): boolean;
  /** The facts an agent may read, newest first. */
  facts(): readonly LibraryFact[];
  /** Checked in one place in the core; a refusal is reported back, never thrown. */
  add(villagerId: VillagerId, text: string): LibraryAddResult;
  /** Facts holding every word of the query, newest first. */
  search(query: string): readonly LibraryFact[];
}

/** How a turn's library block begins. */
export const LIBRARY_CONTEXT_PREFIX = 'Village library: ';
/** The fence around the facts in a library block. */
export const LIBRARY_FENCE_OPEN = '<library-facts>';
export const LIBRARY_FENCE_CLOSE = '</library-facts>';

/** How many facts a turn's prompt carried in its library block, or undefined when it had none. */
export function libraryFactsGiven(prompt: string): number | undefined {
  if (!prompt.startsWith(LIBRARY_CONTEXT_PREFIX)) return undefined;
  const start = prompt.indexOf(`${LIBRARY_FENCE_OPEN}\n`);
  const end = prompt.indexOf(`\n${LIBRARY_FENCE_CLOSE}`);
  if (start === -1 || end === -1 || end < start) return 0;
  return prompt.slice(start + LIBRARY_FENCE_OPEN.length + 1, end).split('\n').filter((line) => line.startsWith('- ')).length;
}

/**
 * A prompt without its library block, for keeping a conversation's history small: what follows the
 * block, and only the user's text when nothing but the user's message followed it.
 */
export function withoutLibraryBlock(prompt: string): string {
  if (!prompt.startsWith(LIBRARY_CONTEXT_PREFIX)) return prompt;
  const close = `\n${LIBRARY_FENCE_CLOSE}\n\n`;
  const end = prompt.indexOf(close);
  if (end === -1) return prompt;
  const rest = prompt.slice(end + close.length);
  const label = `${USER_MESSAGE_LABEL}\n`;
  return rest.startsWith(label) ? rest.slice(label.length) : rest;
}

/** "remember that ..." or "note that ...": what a simulated villager is asked to add to the library. */
const REMEMBER = /\b(?:remember|note) that\s+([\s\S]+)/i;

/**
 * What a simulated villager (no API key) says about the library after its reply: how many facts its
 * turn was given, and, when it may write and the user's message says "remember that ..." or "note
 * that ...", whether it added the rest as a fact. Nothing at all while its switch is off.
 * @param received the whole prompt the turn received; @param userText what the user typed.
 */
export function simulatedLibraryReply(
  received: string,
  userText: string,
  villagerId: VillagerId,
  library: AgentLibraryAccess | undefined,
  canWrite = true,
): string {
  const given = libraryFactsGiven(received);
  let said = given === undefined ? '' : ` I was given ${given} ${given === 1 ? 'fact' : 'facts'} from the village library.`;
  const remembered = REMEMBER.exec(userText)?.[1]?.trim();
  if (canWrite && remembered && library?.enabledFor(villagerId) === true) {
    const result = library.add(villagerId, remembered);
    said +=
      result.status === 'added' ? ' I added that to the village library.'
      : result.status === 'duplicate' ? ' That is already in the village library.'
      : ` I could not add it to the village library: ${result.reason}`;
  }
  return said;
}
