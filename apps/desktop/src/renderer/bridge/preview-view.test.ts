import { describe, expect, it } from 'vitest';
import { parseStartView } from './preview-view.js';

describe('parseStartView', () => {
  it('reads a tile from ?at=x,y', () => {
    expect(parseStartView('?scenario=starter&at=37,31')).toEqual({ x: 37, y: 31 });
  });

  it('ignores a missing or malformed value', () => {
    expect(parseStartView('?scenario=starter')).toBeUndefined();
    expect(parseStartView('?at=37')).toBeUndefined();
    expect(parseStartView('?at=-3,4')).toBeUndefined();
    expect(parseStartView('?at=a,b')).toBeUndefined();
  });
});
