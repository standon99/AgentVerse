import { describe, expect, it } from 'vitest';
import { shareChoices } from './share-choices.js';

const mia = { name: 'Mia', hasConversation: true };
const bram = { name: 'Bram', hasConversation: true };

describe('shareChoices', () => {
  it('offers the three directions in order, named for who tells whom, all enabled when both have spoken', () => {
    const choices = shareChoices(mia, bram);
    expect(choices.map((c) => c.label)).toEqual(['Mia tells Bram', 'Bram tells Mia', 'Both ways']);
    expect(choices.map((c) => c.direction)).toEqual(['carried-tells-target', 'target-tells-carried', 'both']);
    expect(choices.every((c) => c.enabled && c.reason === undefined)).toBe(true);
  });

  it('disables the direction of a villager with no conversation, with a reason, and Both ways with it', () => {
    const choices = shareChoices(mia, { name: 'Bram', hasConversation: false });
    expect(choices.map((c) => c.enabled)).toEqual([true, false, false]);
    expect(choices[1]?.reason).toBe('Bram has no conversation yet.');
    expect(choices[2]?.reason).toBe('Bram has no conversation yet.');
    expect(choices[0]?.reason).toBeUndefined();
  });

  it('disables the other direction when it is the carried villager that has nothing to tell', () => {
    const choices = shareChoices({ name: 'Mia', hasConversation: false }, bram);
    expect(choices.map((c) => c.enabled)).toEqual([false, true, false]);
    expect(choices[0]?.reason).toBe('Mia has no conversation yet.');
    expect(choices[2]?.reason).toBe('Mia has no conversation yet.');
  });

  it('disables everything when neither has spoken, and keeps the labels', () => {
    const choices = shareChoices({ name: 'Mia', hasConversation: false }, { name: 'Bram', hasConversation: false });
    expect(choices.map((c) => c.enabled)).toEqual([false, false, false]);
    expect(choices.map((c) => c.label)).toEqual(['Mia tells Bram', 'Bram tells Mia', 'Both ways']);
  });
});

describe('shareChoices never leaves a greyed choice without a reason', () => {
  it('gives every disabled choice a plain reason, and no reason to an enabled one', () => {
    for (const carriedSpoke of [true, false]) {
      for (const targetSpoke of [true, false]) {
        const choices = shareChoices({ name: 'Mia', hasConversation: carriedSpoke }, { name: 'Bram', hasConversation: targetSpoke });
        for (const choice of choices) {
          expect(Boolean(choice.reason)).toBe(!choice.enabled);
        }
      }
    }
  });
});
