import { describe, expect, it, vi } from 'vitest';
import { focusForTyping, kindOfPress, usingTouch, watchInputKind } from './input-kind.js';

function page(kind?: string) {
  const documentElement = { dataset: (kind ? { input: kind } : {}) as Record<string, string> };
  let press: ((event: { pointerType: string }) => void) | undefined;
  const addEventListener = (type: string, listener: typeof press, capture: boolean): void => {
    expect([type, capture]).toEqual(['pointerdown', true]);
    press = listener;
  };
  const doc = { documentElement, addEventListener } as unknown as Document;
  const field = { ownerDocument: doc, focus: vi.fn() };
  return { doc, documentElement, field, press: (pointerType: string) => press?.({ pointerType }) };
}

describe('input kind', () => {
  it('counts a pen as touch and anything else as a mouse', () => {
    expect(['touch', 'pen', 'mouse', ''].map(kindOfPress)).toEqual(['touch', 'touch', 'mouse', 'mouse']);
  });

  it('follows the last press, and is a mouse until there is one', () => {
    const { doc, documentElement, press } = page();
    watchInputKind(doc);
    expect(usingTouch(documentElement)).toBe(false);
    press('touch');
    expect(usingTouch(documentElement)).toBe(true);
    press('mouse');
    expect(usingTouch(documentElement)).toBe(false);
  });

  it('puts the cursor in a new field for a mouse or keyboard, never for a finger', () => {
    for (const kind of [undefined, 'mouse', 'touch']) {
      const { field } = page(kind);
      focusForTyping(field as unknown as HTMLElement);
      expect(field.focus).toHaveBeenCalledTimes(kind === 'touch' ? 0 : 1);
    }
  });
});
