import { describe, expect, it } from 'vitest';
import { performanceMenuEntries } from './performance-button.js';

describe('performance menu', () => {
  it('lists all four choices, marks the saved choice and explains Automatic', () => {
    expect(performanceMenuEntries('balanced', { processors: 12, memoryGb: 32 })).toEqual([
      { value: 'automatic', label: 'Automatic', checked: false, description: 'Full: plugged in, 12 processors, 32 GB' },
      { value: 'eco', label: 'Eco', checked: false, description: undefined },
      { value: 'balanced', label: 'Balanced', checked: true, description: undefined },
      { value: 'full', label: 'Full', checked: false, description: undefined },
    ]);
  });

  it('explains battery power and unavailable measurements', () => {
    expect(performanceMenuEntries('automatic', { onBattery: true })[0]).toMatchObject({
      checked: true,
      description: 'Eco: on battery, processor count unavailable, memory unavailable',
    });
  });
});
