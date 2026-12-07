import { describe, expect, it } from 'vitest';
import type { LibraryBridge, LibraryCommand, LibraryFact, LibraryUpdate, LibraryView } from '@agentverse/protocol';
import { LibraryState } from '../game/library-state.js';
import { BUILD_FIRST, countText, EMPTY_LIBRARY, emptyText, filterFacts, librarySwitchState, sharersText } from './library-model.js';

const facts: LibraryFact[] = [
  { id: 'b', text: 'Deploy only on Fridays', authorId: 'otto', authorName: 'Otto', createdAt: '2026-12-02T00:00:00Z' },
  { id: 'a', text: 'The deploy script is tools/deploy.sh', authorId: 'owner', authorName: 'You', createdAt: '2026-12-01T00:00:00Z' },
];
const view: LibraryView = { open: true, facts, capacity: 200, sharers: [{ id: 'otto', name: 'Otto' }, { id: 'mia', name: 'Mia' }] };

describe('the library panel model', () => {
  it('filters as you type, by every word, in the text or the author, keeping the order', () => {
    expect(filterFacts(facts, '').map((f) => f.id)).toEqual(['b', 'a']);
    expect(filterFacts(facts, '  deploy ').map((f) => f.id)).toEqual(['b', 'a']);
    expect(filterFacts(facts, 'deploy SCRIPT').map((f) => f.id)).toEqual(['a']);
    expect(filterFacts(facts, 'you').map((f) => f.id)).toEqual(['a']);
    expect(filterFacts(facts, 'nothing')).toEqual([]);
  });

  it('counts, names who shares it and says what an empty list means', () => {
    expect(countText(view)).toBe('2 of 200');
    expect(sharersText(view)).toBe('Shared by Otto and Mia.');
    expect(sharersText({ sharers: [] })).toBe('No villager shares the library yet.');
    expect(emptyText({ facts: [] }, '')).toBe(EMPTY_LIBRARY);
    expect(EMPTY_LIBRARY).toBe("No facts yet. Turn on Share library facts in a villager's chat.");
    expect(emptyText(view, ' roof ')).toBe('No facts match “roof”.');
  });

  it('shows the chat switch off by default, on when shared, and disabled with no library', () => {
    expect(librarySwitchState(undefined, true, 'claude')).toEqual({ checked: false, disabled: false, note: 'Does not see the library.' });
    expect(librarySwitchState(true, true, 'claude')).toEqual({ checked: true, disabled: false, note: 'Reads the village library and may add facts to it.' });
    expect(librarySwitchState(true, true, 'simulated').note).toBe('Reads the village library and may add facts to it.');
    expect(librarySwitchState(true, true, 'local').note).toBe("This villager's model can read the library but not add to it.");
    expect(librarySwitchState(true, false, 'claude')).toEqual({ checked: false, disabled: true, note: BUILD_FIRST });
    expect(BUILD_FIRST).toBe('Build a library first.');
  });
});

/** A bridge over a list of facts, applying commands as the core does. */
class FakeLibraryBridge implements LibraryBridge {
  private current: LibraryView = { ...view, facts: [...facts] };
  private listener: ((update: LibraryUpdate) => void) | undefined;
  async getLibrary(): Promise<LibraryView> {
    return this.current;
  }
  async libraryCommand(command: LibraryCommand) {
    if (command.type === 'add') {
      this.current = { ...this.current, facts: [{ id: 'c', text: command.text, authorId: 'owner', authorName: 'You', createdAt: '2026-12-07T00:00:00Z' }, ...this.current.facts] };
    } else if (command.type === 'remove') {
      this.current = { ...this.current, facts: this.current.facts.filter((f) => f.id !== command.id) };
    }
    return { view: this.current };
  }
  onLibraryUpdate(listener: (update: LibraryUpdate) => void): () => void {
    this.listener = listener;
    return () => (this.listener = undefined);
  }
  push(update: LibraryUpdate): void {
    this.listener?.(update);
  }
}

describe('the library state the panel reads', () => {
  it('follows adds and removes from commands and pushes, passing on who added a fact', async () => {
    const bridge = new FakeLibraryBridge();
    const state = new LibraryState(bridge);
    const seen: (string | undefined)[] = [];
    state.subscribe((update) => seen.push(update.addedBy));
    await state.connect();
    expect(state.isOpen).toBe(true);
    state.set((await bridge.libraryCommand({ type: 'add', text: 'Owner note.' })).view);
    expect(state.current?.facts.map((f) => f.id)).toEqual(['c', 'b', 'a']);
    state.set((await bridge.libraryCommand({ type: 'remove', id: 'b' })).view);
    expect(filterFacts(state.current?.facts ?? [], '').map((f) => f.id)).toEqual(['c', 'a']);
    bridge.push({ view: { ...view, open: false }, addedBy: 'Mia' });
    expect(state.isOpen).toBe(false);
    expect(seen).toEqual([undefined, undefined, undefined, 'Mia']);
    state.disconnect();
  });
});
