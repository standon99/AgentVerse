import { describe, expect, it } from 'vitest';
import { MAX_FACT_LENGTH, MAX_LIBRARY_FACTS } from '@agentverse/protocol';
import { InMemoryDocumentStore } from '../ports.js';
import { checkFactText, LIBRARY_FORMAT, readLibraryDocument, searchFacts, TOO_LONG } from './library-rules.js';
import { LibraryService, OWNER } from './library-service.js';

const MIA = { id: 'mia', name: 'Mia' };

function service(store = new InMemoryDocumentStore(), open = true) {
  let n = 0;
  const errors: string[] = [];
  const library = new LibraryService({
    store,
    clock: { now: () => new Date('2026-12-07T09:00:00Z') },
    newId: () => `fact-${++n}`,
    reportError: (message) => errors.push(message),
  });
  library.setOpen(open);
  return { library, store, errors };
}

describe('fact rules', () => {
  it('trims a fact and folds single line breaks and runs of spaces into one line', () => {
    expect(checkFactText('  The key   is under\nthe mat.  ')).toEqual({ ok: true, text: 'The key is under the mat.' });
  });

  it('refuses empty text, a second paragraph, control characters and text over the length limit', () => {
    expect(checkFactText('   ')).toMatchObject({ ok: false });
    expect(checkFactText('One.\n\nTwo.')).toEqual({ ok: false, reason: 'A fact must be a single paragraph.' });
    expect(checkFactText('Bell\u0007 rings')).toEqual({ ok: false, reason: 'A fact cannot hold control characters.' });
    expect(checkFactText('x'.repeat(MAX_FACT_LENGTH))).toMatchObject({ ok: true });
    expect(checkFactText('x'.repeat(MAX_FACT_LENGTH + 1))).toEqual({ ok: false, reason: TOO_LONG });
  });

  it('searches by every word, in the text or the author, newest first', () => {
    const facts = [
      { id: 'a', text: 'The deploy script is tools/deploy.sh', authorId: 'mia', authorName: 'Mia', createdAt: '2026-12-01T00:00:00Z' },
      { id: 'b', text: 'Deploy only on Fridays', authorId: 'otto', authorName: 'Otto', createdAt: '2026-12-02T00:00:00Z' },
    ];
    expect(searchFacts(facts, 'deploy').map((f) => f.id)).toEqual(['b', 'a']);
    expect(searchFacts(facts, 'DEPLOY script').map((f) => f.id)).toEqual(['a']);
    expect(searchFacts(facts, 'otto').map((f) => f.id)).toEqual(['b']);
    expect(searchFacts(facts, 'nothing')).toEqual([]);
  });

  it('reads a saved document, dropping malformed facts, and refuses damaged or unknown ones', () => {
    const good = { id: 'a', text: 'A fact.', authorId: 'mia', authorName: 'Mia', createdAt: '2026-12-01T00:00:00Z' };
    expect(readLibraryDocument({ format: LIBRARY_FORMAT, version: 1, facts: [good, { id: 7 }, { ...good, id: 'b', text: '' }] })).toEqual([good]);
    expect(readLibraryDocument({ format: 'something-else', version: 1, facts: [good] })).toBeUndefined();
    expect(readLibraryDocument({ format: LIBRARY_FORMAT, version: 2, facts: [good] })).toBeUndefined();
    expect(readLibraryDocument('not a library')).toBeUndefined();
    expect(readLibraryDocument(undefined)).toBeUndefined();
  });
});

describe('LibraryService', () => {
  it('adds a fact with its author and time, lists newest first and saves the document', async () => {
    const { library, store } = service();
    expect(library.add('The square is paved.', MIA)).toMatchObject({ status: 'added', fact: { id: 'fact-1', authorName: 'Mia', createdAt: '2026-12-07T09:00:00.000Z' } });
    library.add('Bram likes tabs.', OWNER);
    expect(library.list().map((f) => f.text)).toEqual(['Bram likes tabs.', 'The square is paved.']);
    expect(library.list()[0]).toMatchObject({ authorId: 'owner', authorName: 'You' });
    await library.stop();
    expect(store.saved).toEqual({ format: LIBRARY_FORMAT, version: 1, facts: [expect.objectContaining({ text: 'The square is paved.' }), expect.objectContaining({ text: 'Bram likes tabs.' })] });
  });

  it('does not add the same text twice, ignoring case and spaces', () => {
    const { library } = service();
    library.add('Lunch is at noon.', MIA);
    expect(library.add('  lunch IS at   noon. ', OWNER)).toEqual({ status: 'duplicate' });
    expect(library.list()).toHaveLength(1);
  });

  it(`holds at most ${MAX_LIBRARY_FACTS} facts, dropping the oldest`, () => {
    const { library } = service();
    for (let i = 1; i <= MAX_LIBRARY_FACTS + 2; i++) library.add(`Fact number ${i}.`, MIA);
    const texts = library.list().map((f) => f.text);
    expect(texts).toHaveLength(MAX_LIBRARY_FACTS);
    expect(texts[0]).toBe(`Fact number ${MAX_LIBRARY_FACTS + 2}.`);
    expect(texts.at(-1)).toBe('Fact number 3.');
  });

  it('reports refused text instead of throwing, and keeps nothing', () => {
    const { library } = service();
    expect(library.add('x'.repeat(MAX_FACT_LENGTH + 1), MIA)).toEqual({ status: 'refused', reason: TOO_LONG });
    expect(library.add('One.\n\nTwo.', MIA)).toMatchObject({ status: 'refused' });
    expect(library.list()).toEqual([]);
  });

  it('keeps its facts but refuses new ones while no library stands', () => {
    const { library } = service();
    library.add('Kept.', MIA);
    library.setOpen(false);
    expect(library.add('Not now.', MIA)).toMatchObject({ status: 'refused', reason: expect.stringContaining('Build a library first') });
    expect(library.list().map((f) => f.text)).toEqual(['Kept.']);
  });

  it('removes and clears, announcing each change and who added a fact', () => {
    const { library } = service();
    const changes: (string | undefined)[] = [];
    library.onChange((change) => changes.push(change.added?.authorName));
    const added = library.add('One.', MIA);
    library.add('Two.', OWNER);
    library.remove(added.status === 'added' ? added.fact.id : '');
    library.remove('unknown');
    expect(library.list().map((f) => f.text)).toEqual(['Two.']);
    library.clear();
    expect(library.list()).toEqual([]);
    expect(changes).toEqual(['Mia', 'You', undefined, undefined]);
  });

  it('loads a damaged or unknown file as an empty library and leaves the file alone until a real change', async () => {
    const damaged = { format: 'agentverse/library', version: 99, facts: 'lots' };
    const { library, store } = service(new InMemoryDocumentStore(damaged));
    await library.load();
    expect(library.list()).toEqual([]);
    library.setOpen(false);
    library.setOpen(true);
    await library.stop();
    expect(store.saved).toEqual(damaged);
    library.add('A real change.', MIA);
    await library.stop();
    expect(store.saved).toMatchObject({ format: LIBRARY_FORMAT, facts: [expect.objectContaining({ text: 'A real change.' })] });
  });

  it('starts empty when the store cannot be read', async () => {
    const store = new InMemoryDocumentStore();
    store.load = async () => {
      throw new Error('disk on fire');
    };
    const { library, errors } = service(store);
    await library.load();
    expect(library.list()).toEqual([]);
    expect(errors).toHaveLength(1);
  });
});
