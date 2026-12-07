import { MAX_FACT_LENGTH, MAX_LIBRARY_FACTS, type LibraryFact } from '@agentverse/protocol';

/** The refusal for a fact that is too long, as agents and the panel are told it. */
export const TOO_LONG = 'The library is full of longer notes; shorten it.';

/** A fact's text after checking: trimmed and ready to keep, or why it cannot be kept. */
export type CheckedText = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly reason: string };

/** Control characters other than the line breaks and tabs that whitespace folding turns into spaces. */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u2028\u2029]/;
/** A blank line (or more) inside the text: a second paragraph. */
const PARAGRAPH_BREAK = /\n[ \t]*\r?\n/;

/**
 * The one place a fact's text is checked, whoever wrote it: trimmed, one paragraph, no control
 * characters, 1 to `MAX_FACT_LENGTH` characters. Single line breaks and runs of spaces fold to one
 * space, so a fact is always one line.
 */
export function checkFactText(raw: string): CheckedText {
  const normalised = raw.replace(/\r\n?/g, '\n').trim();
  if (normalised.length === 0) return { ok: false, reason: 'A fact needs some text.' };
  if (CONTROL.test(normalised)) return { ok: false, reason: 'A fact cannot hold control characters.' };
  if (PARAGRAPH_BREAK.test(normalised)) return { ok: false, reason: 'A fact must be a single paragraph.' };
  const text = normalised.replace(/\s+/g, ' ');
  if (text.length > MAX_FACT_LENGTH) return { ok: false, reason: TOO_LONG };
  return { ok: true, text };
}

/** What makes two facts the same: their text ignoring case and spaces. */
export function factKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, '');
}

/** Whether the library already holds this text. */
export function holds(facts: readonly LibraryFact[], text: string): boolean {
  const key = factKey(text);
  return facts.some((fact) => factKey(fact.text) === key);
}

/** The facts after adding one, oldest first; past the cap the oldest go. */
export function withFact(facts: readonly LibraryFact[], fact: LibraryFact, cap = MAX_LIBRARY_FACTS): readonly LibraryFact[] {
  return [...facts, fact].slice(-cap);
}

/** Newest first, as agents and the panel read them. Facts are kept oldest first. */
export function newestFirst(facts: readonly LibraryFact[]): LibraryFact[] {
  return [...facts].reverse();
}

/** The most matches a search gives back. */
export const MAX_SEARCH_RESULTS = 20;

/**
 * Facts holding every word of the query (ignoring case), in their text or their author's name,
 * newest first. An empty query matches everything.
 */
export function searchFacts(facts: readonly LibraryFact[], query: string, limit = MAX_SEARCH_RESULTS): LibraryFact[] {
  const words = query.toLowerCase().split(/\s+/).filter((word) => word.length > 0);
  return newestFirst(facts)
    .filter((fact) => {
      const haystack = `${fact.text} ${fact.authorName}`.toLowerCase();
      return words.every((word) => haystack.includes(word));
    })
    .slice(0, limit);
}

export const LIBRARY_FORMAT = 'agentverse/library';

/** What `library.json` holds. Facts oldest first. */
export interface LibraryDocument {
  readonly format: typeof LIBRARY_FORMAT;
  readonly version: 1;
  readonly facts: readonly LibraryFact[];
}

/**
 * The facts in a saved document, or undefined when it is damaged or of an unknown format (the
 * library then starts empty and the file is left alone until the next real change). Single
 * malformed facts are dropped; the rest load.
 */
export function readLibraryDocument(raw: unknown): LibraryFact[] | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  if (record['format'] !== LIBRARY_FORMAT || record['version'] !== 1 || !Array.isArray(record['facts'])) return undefined;
  const facts = record['facts'].flatMap((entry: unknown): LibraryFact[] => {
    if (typeof entry !== 'object' || entry === null) return [];
    const { id, text, authorId, authorName, createdAt } = entry as Record<string, unknown>;
    if (typeof id !== 'string' || typeof text !== 'string' || typeof authorId !== 'string' || typeof authorName !== 'string' || typeof createdAt !== 'string') return [];
    const checked = checkFactText(text);
    return checked.ok ? [{ id, text: checked.text, authorId, authorName, createdAt }] : [];
  });
  return facts.slice(-MAX_LIBRARY_FACTS);
}

export function libraryDocument(facts: readonly LibraryFact[]): LibraryDocument {
  return { format: LIBRARY_FORMAT, version: 1, facts };
}
