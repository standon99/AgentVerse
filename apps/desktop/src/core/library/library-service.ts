import { LIBRARY_OWNER_ID, type LibraryAddResult, type LibraryFact } from '@agentverse/protocol';
import type { Clock, DocumentStore, IdGenerator } from '../ports.js';
import { checkFactText, holds, libraryDocument, newestFirst, readLibraryDocument, searchFacts, withFact } from './library-rules.js';

export interface LibraryServiceDeps {
  readonly store: DocumentStore;
  readonly clock: Clock;
  readonly newId: IdGenerator;
  readonly reportError: (message: string, error: unknown) => void;
}

/** Who writes a fact: a villager, or the user from the library panel. */
export interface FactAuthor {
  readonly id: string;
  readonly name: string;
}

/** The user, as the author of facts added from the panel. */
export const OWNER: FactAuthor = { id: LIBRARY_OWNER_ID, name: 'You' };

/** What changed: `added` names who added a fact, when one was added. */
export interface LibraryChange {
  readonly added?: LibraryFact;
}

/**
 * The village library: one shared list of short facts, saved as `library.json`. Holds at most 200,
 * dropping the oldest; refuses exact duplicates; checks every fact in one place whoever wrote it.
 * It works only while a library building stands (`setOpen`): otherwise facts are kept but nobody
 * can add any. A damaged or unknown file loads as an empty library and is not overwritten until
 * the next real change.
 */
export class LibraryService {
  /** Oldest first. */
  private facts: readonly LibraryFact[] = [];
  private open = false;
  private readonly listeners = new Set<(change: LibraryChange) => void>();
  private saveQueue: Promise<void> = Promise.resolve();

  constructor(private readonly deps: LibraryServiceDeps) {}

  async load(): Promise<void> {
    try {
      this.facts = readLibraryDocument(await this.deps.store.load()) ?? [];
    } catch (error) {
      this.deps.reportError('Could not read the library; starting with an empty one', error);
      this.facts = [];
    }
  }

  /** Waits for writes still on their way. */
  async stop(): Promise<void> {
    await this.saveQueue;
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** Whether a library building stands. A change is announced. */
  setOpen(open: boolean): void {
    if (open === this.open) return;
    this.open = open;
    this.emit({});
  }

  /** Newest first. */
  list(): LibraryFact[] {
    return newestFirst(this.facts);
  }

  search(query: string): LibraryFact[] {
    return searchFacts(this.facts, query);
  }

  /** Adds a fact, or says why not. Never throws. */
  add(text: string, author: FactAuthor): LibraryAddResult {
    if (!this.open) return { status: 'refused', reason: 'There is no library in the village. Build a library first.' };
    const checked = checkFactText(text);
    if (!checked.ok) return { status: 'refused', reason: checked.reason };
    if (holds(this.facts, checked.text)) return { status: 'duplicate' };
    const fact: LibraryFact = {
      id: this.deps.newId(),
      text: checked.text,
      authorId: author.id,
      authorName: author.name,
      createdAt: this.deps.clock.now().toISOString(),
    };
    this.facts = withFact(this.facts, fact);
    this.changed({ added: fact });
    return { status: 'added', fact };
  }

  /** The user removes a fact. Unknown ids are ignored. */
  remove(id: string): void {
    const kept = this.facts.filter((fact) => fact.id !== id);
    if (kept.length === this.facts.length) return;
    this.facts = kept;
    this.changed({});
  }

  clear(): void {
    if (this.facts.length === 0) return;
    this.facts = [];
    this.changed({});
  }

  onChange(listener: (change: LibraryChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(change: LibraryChange): void {
    const document = libraryDocument(this.facts);
    this.saveQueue = this.saveQueue
      .then(() => this.deps.store.save(document))
      .catch((error: unknown) => this.deps.reportError('Could not save the library', error));
    this.emit(change);
  }

  private emit(change: LibraryChange): void {
    for (const listener of [...this.listeners]) listener(change);
  }
}
