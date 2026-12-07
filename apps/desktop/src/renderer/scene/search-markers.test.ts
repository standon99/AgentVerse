import { describe, expect, it } from 'vitest';
import { arrowBob, arrowTop } from './search-markers.js';

describe('search arrow', () => {
  it('bobs through two whole pixels each second and stays still with reduced motion', () => {
    const times = [0, 250, 500, 750, 1000];
    expect(times.map((now) => arrowBob(now, false))).toEqual([0, 1, 2, 1, 0]);
    expect(times.map((now) => arrowBob(now, true))).toEqual([0, 0, 0, 0, 0]);
  });

  it('leaves room above the head, name tag, or speech bubble at whole zoom levels', () => {
    expect(arrowTop(150, undefined, 1, 0)).toBe(125);
    expect(arrowTop(150, 125, 2, 0)).toBe(75);
    expect(arrowTop(150, 80, 3, 2)).toBe(-1);
    expect(arrowTop(150, 200, 1, 0)).toBe(125);
  });
});
