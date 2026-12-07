import { describe, expect, it } from 'vitest';
import { performancePreference, soundPreference } from './preferences.js';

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

describe('sound preference', () => {
  it('defaults to on when nothing is stored', () => {
    expect(soundPreference(fakeStorage()).load()).toBe(true);
  });

  it('saves off and on under one key', () => {
    const storage = fakeStorage();
    soundPreference(storage).save(false);
    expect(storage.getItem('agent-village.sound')).toBe('off');
    expect(soundPreference(storage).load()).toBe(false);
    soundPreference(storage).save(true);
    expect(storage.getItem('agent-village.sound')).toBe('on');
    expect(soundPreference(storage).load()).toBe(true);
  });

  it('stays on for a corrupt value', () => {
    const storage = fakeStorage();
    storage.setItem('agent-village.sound', 'loud');
    expect(soundPreference(storage).load()).toBe(true);
  });
});
