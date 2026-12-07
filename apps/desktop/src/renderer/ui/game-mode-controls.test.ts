import { expect, it } from 'vitest';
import { modeMenuEntries, weatherLockReason } from './mode-button.js';
import { resourceBarModel } from './resource-bar.js';

it('shows the two game modes and checks the current one', () => {
  for (const current of ['survival', 'creative'] as const) {
    const entries = modeMenuEntries(current);
    expect(entries.map(({ label }) => label)).toEqual(['Survival', 'Creative']);
    expect(entries.filter(({ checked }) => checked).map(({ mode }) => mode)).toEqual([current]);
  }
  expect(weatherLockReason('survival')).toContain('Switch to Creative');
  expect(weatherLockReason('creative')).toBeNull();
});

it('shows live material counts in Survival and dims unlimited materials in Creative', () => {
  const resources = { wood: 0, stone: 12 };
  expect(resourceBarModel('survival', resources)).toMatchObject({
    dimmed: false,
    entries: [{ item: 'wood', label: 'Wood', text: '0' }, { item: 'stone', label: 'Stone', text: '12' }],
  });
  expect(resourceBarModel('creative', resources)).toMatchObject({
    dimmed: true,
    entries: [{ item: 'wood', text: '\u221e' }, { item: 'stone', text: '\u221e' }],
  });
});
