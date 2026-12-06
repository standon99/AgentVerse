import { describe, expect, it } from 'vitest';
import { hoursUntil, parseSky, phaseOfHour } from './preview-sky.js';

describe('preview sky', () => {
  it('reads weather and time from the address, ignoring anything else', () => {
    expect(parseSky('?seed=3&weather=storm')).toEqual({ weather: 'storm' });
    expect(parseSky('?weather=fog&time=night')).toEqual({ weather: 'fog', time: 'night' });
    expect(parseSky('?weather=hail&time=noon')).toEqual({});
    expect(parseSky('')).toEqual({});
  });

  it('knows the phase of an hour as the simulation does', () => {
    expect([4.9, 5, 6.9, 7, 18.9, 19, 20.9, 21].map(phaseOfHour)).toEqual(['night', 'dawn', 'dawn', 'day', 'day', 'dusk', 'dusk', 'night']);
  });

  it('works out how long to wait for a phase, and does not wait when already in it', () => {
    expect(hoursUntil(7, 'day')).toBe(0);
    expect(hoursUntil(7, 'night')).toBe(16);
    expect(hoursUntil(7, 'dawn')).toBe(23);
    expect(hoursUntil(22, 'dawn')).toBe(8);
    expect(hoursUntil(12, 'dusk')).toBe(8);
  });
});
