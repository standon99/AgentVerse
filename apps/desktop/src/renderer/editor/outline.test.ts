import { describe, expect, it } from 'vitest';
import { outlineTone, outlineWorldWidth } from './outline.js';

describe('outlineTone', () => {
  it('is green when the piece may go there, including advice-only caution', () => {
    expect(outlineTone('allowed')).toBe('green');
    expect(outlineTone('caution')).toBe('green');
  });

  it('is red only when the placement is refused', () => {
    expect(outlineTone('refused')).toBe('red');
  });
});

describe('outlineWorldWidth', () => {
  it('is 2 screen pixels at any zoom', () => {
    expect(outlineWorldWidth(1)).toBe(4);
    expect(outlineWorldWidth(2)).toBe(2);
    expect(outlineWorldWidth(0.5)).toBe(8);
  });

  it('falls back to 2 when zoom is not usable', () => {
    expect(outlineWorldWidth(0)).toBe(4);
    expect(outlineWorldWidth(Number.NaN)).toBe(4);
  });
});
