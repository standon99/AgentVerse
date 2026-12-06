import { describe, expect, it } from 'vitest';
import { skyDescription, skyIcon, skyMenuEntries } from './sky-format.js';

describe('sky indicator text', () => {
  it('says the weather and the time of day', () => {
    expect(skyDescription('rain', 'night')).toBe('Rain at night');
    expect(skyDescription('clear', 'day')).toBe('Clear in daytime');
    expect(skyDescription('fog', 'dawn')).toBe('Fog at dawn');
    expect(skyDescription('storm', 'dusk')).toBe('Storm at dusk');
  });

  it('adds "(held)" to the tooltip only while a weather is held', () => {
    expect(skyDescription('rain', 'night', true)).toBe('Rain at night (held)');
    expect(skyDescription('rain', 'night', false)).toBe('Rain at night');
    expect(skyDescription('clear', 'day', true)).toBe('Clear in daytime (held)');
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

describe('sky menu entries', () => {
  const labels = (entries: ReturnType<typeof skyMenuEntries>): string[] => entries.map((e) => e.label);
  const marked = (entries: ReturnType<typeof skyMenuEntries>): string[] => entries.filter((e) => e.marked).map((e) => e.choice);

  it('lists Automatic and the five weathers, in that order, with what each asks for', () => {
    const entries = skyMenuEntries('clear', false);
    expect(labels(entries)).toEqual(['Automatic', 'Clear', 'Cloudy', 'Rain', 'Storm', 'Fog']);
    expect(entries.map((e) => e.choice)).toEqual(['automatic', 'clear', 'cloudy', 'rain', 'storm', 'fog']);
  });

  it('marks Automatic while nothing is held, whatever the sky shows', () => {
    for (const weather of ['clear', 'cloudy', 'rain', 'storm', 'fog'] as const) expect(marked(skyMenuEntries(weather, false))).toEqual(['automatic']);
  });

  it('marks exactly the held weather, and only it', () => {
    for (const weather of ['clear', 'cloudy', 'rain', 'storm', 'fog'] as const) expect(marked(skyMenuEntries(weather, true))).toEqual([weather]);
  });
});
