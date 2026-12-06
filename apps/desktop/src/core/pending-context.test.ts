import { describe, expect, it } from 'vitest';
import { namesPhrase, userMessageOf, type SharedContextNote } from '@agent-village/protocol';
import { composePrompt, contextFromField, MAX_PENDING_NOTES, senderNames, withNote } from './pending-context.js';

function note(fromId: string, fromName: string, text = `Note from ${fromName}`): SharedContextNote {
  return { fromId, fromName, title: `${fromName}'s first prompt`, text, sharedAt: '2026-12-06T10:00:00.000Z' };
}

describe('withNote', () => {
  it('adds notes oldest first', () => {
    const notes = withNote(withNote([], note('mia', 'Mia')), note('otto', 'Otto'));
    expect(senderNames(notes)).toEqual(['Mia', 'Otto']);
  });

  it('lets a newer note from the same teller replace the older one, as the newest', () => {
    const first = withNote(withNote([], note('mia', 'Mia', 'old')), note('otto', 'Otto'));
    const notes = withNote(first, note('mia', 'Mia', 'new'));
    expect(notes.map((n) => n.text)).toEqual(['Note from Otto', 'new']);
  });

  it('holds at most three, pushing the oldest out', () => {
    let notes: readonly SharedContextNote[] = [];
    for (const [id, name] of [['a', 'Ann'], ['b', 'Bea'], ['c', 'Cai'], ['d', 'Dov']] as const) notes = withNote(notes, note(id, name));
    expect(MAX_PENDING_NOTES).toBe(3);
    expect(senderNames(notes)).toEqual(['Bea', 'Cai', 'Dov']);
  });

  it('does not change the notes it is given', () => {
    const before = [note('mia', 'Mia')];
    withNote(before, note('otto', 'Otto'));
    expect(before).toHaveLength(1);
  });
});

describe('namesPhrase and contextFromField', () => {
  it('reads as a phrase', () => {
    expect(namesPhrase(['Mia'])).toBe('Mia');
    expect(namesPhrase(['Mia', 'Otto'])).toBe('Mia and Otto');
    expect(namesPhrase(['Mia', 'Otto', 'Bram'])).toBe('Mia, Otto and Bram');
  });

  it('names the senders for the view, and says nothing at all with no notes', () => {
    expect(contextFromField({})).toEqual({});
    expect('contextFrom' in contextFromField({ pendingContext: [] })).toBe(false);
    expect(contextFromField({ pendingContext: [note('mia', 'Mia'), note('otto', 'Otto')] })).toEqual({ contextFrom: ['Mia', 'Otto'] });
  });
});

describe('composePrompt', () => {
  it('is the user\'s text as typed when there are no notes', () => {
    expect(composePrompt([], 'hello')).toBe('hello');
  });

  it('puts each note under who told it and which conversation it came from, then the user\'s message', () => {
    const composed = composePrompt([note('mia', 'Mia', 'Briefing text.')], 'What next?');
    expect(composed).toBe(
      'Context shared by Mia (from their conversation "Mia\'s first prompt"):\nBriefing text.\n\nThe user\'s message:\nWhat next?',
    );
  });

  it('lists several notes in order before the user\'s message', () => {
    const composed = composePrompt([note('mia', 'Mia'), note('otto', 'Otto')], 'Go');
    expect(composed.indexOf('Context shared by Mia')).toBeLessThan(composed.indexOf('Context shared by Otto'));
    expect(composed.indexOf('Context shared by Otto')).toBeLessThan(composed.indexOf("The user's message:"));
    expect(composed.endsWith('\nGo')).toBe(true);
  });
});

describe('userMessageOf', () => {
  it('gives back what the user typed from a composed prompt', () => {
    expect(userMessageOf(composePrompt([note('mia', 'Mia'), note('otto', 'Otto')], 'Go\nand then some'))).toBe('Go\nand then some');
  });

  it('leaves any other prompt alone, even one that mentions the label', () => {
    expect(userMessageOf('plain')).toBe('plain');
    expect(userMessageOf("tell me about The user's message:\nthings")).toBe("tell me about The user's message:\nthings");
  });
});
