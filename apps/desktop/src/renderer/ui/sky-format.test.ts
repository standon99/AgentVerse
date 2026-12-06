import { describe, expect, it } from 'vitest';
import { skyDescription, skyIcon } from './sky-format.js';

describe('sky indicator text', () => {
  it('says the weather and the time of day', () => {
    expect(skyDescription('rain', 'night')).toBe('Rain at night');
    expect(skyDescription('clear', 'day')).toBe('Clear in daytime');
    expect(skyDescription('fog', 'dawn')).toBe('Fog at dawn');
    expect(skyDescription('storm', 'dusk')).toBe('Storm at dusk');
  });

  it('shows the time of day when clear and the weather otherwise', () => {
    expect(skyIcon('clear', 'day')).toBe('sun');
    expect(skyIcon('clear', 'night')).toBe('moon');
    expect(skyIcon('clear', 'dawn')).toBe('dawn');
    expect(skyIcon('clear', 'dusk')).toBe('dusk');
    expect(skyIcon('storm', 'night')).toBe('storm');
    expect(skyIcon('cloudy', 'day')).toBe('cloudy');
  });
});
