import { describe, expect, it } from 'vitest';
import { performancePreference } from './preferences.js';

function fakeStorage() {
  const entries = new Map<string, string>();
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, value); },
  };
}

describe('performance preference', () => {
  it('defaults to Automatic when no choice is stored', () => {
    expect(performancePreference(fakeStorage()).load()).toBe('automatic');
  });

  it('saves the choice under one key and loads it again', () => {
    const storage = fakeStorage();
    performancePreference(storage).save('balanced');
    expect(storage.getItem('agent-village.performance')).toBe('balanced');
    expect(performancePreference(storage).load()).toBe('balanced');
  });

  it('falls back to Automatic for a corrupt choice', () => {
    const storage = fakeStorage();
    storage.setItem('agent-village.performance', 'turbo');
    expect(performancePreference(storage).load()).toBe('automatic');
  });
});
