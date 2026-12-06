import { describe, expect, it } from 'vitest';
import { CLICK_SLOP, PointerGesture } from './pointer-gesture.js';

const at = (x: number, y = 100) => ({ x, y });

describe('PointerGesture', () => {
  it('a press and release within the slop is a click, on a villager or not', () => {
    const g = new PointerGesture();
    g.down(at(100), 'primary', 'mia');
    expect(g.move(at(100 + CLICK_SLOP - 1))).toEqual([]);
    expect(g.up(at(102), 'primary')).toEqual([{ kind: 'click', button: 'primary', at: at(102) }]);
    g.down(at(100), 'secondary', undefined);
    expect(g.up(at(100), 'secondary')).toEqual([{ kind: 'click', button: 'secondary', at: at(100) }]);
  });

  it('dragging empty ground pans and never clicks', () => {
    const g = new PointerGesture();
    g.down(at(100), 'primary', undefined);
    expect(g.move(at(110))).toEqual([{ kind: 'pan', dx: 10, dy: 0 }]);
    expect(g.move(at(115))).toEqual([{ kind: 'pan', dx: 5, dy: 0 }]);
    expect(g.up(at(115), 'primary')).toEqual([{ kind: 'pan-end' }]);
  });

  it('dragging a villager picks it up, carries it and drops it, without panning', () => {
    const g = new PointerGesture();
    g.down(at(100), 'primary', 'mia');
    expect(g.move(at(110))).toEqual([
      { kind: 'pick', villagerId: 'mia', at: at(100) },
      { kind: 'carry', at: at(110) },
    ]);
    expect(g.carrying).toBe(true);
    expect(g.move(at(130))).toEqual([{ kind: 'carry', at: at(130) }]);
    expect(g.up(at(131), 'primary')).toEqual([{ kind: 'drop', at: at(131) }]);
    expect(g.pressed).toBe(false);
  });

  it('Escape cancels a carry and the release then does nothing', () => {
    const g = new PointerGesture();
    g.down(at(100), 'primary', 'mia');
    g.move(at(120));
    expect(g.cancel()).toEqual([{ kind: 'cancel-carry' }]);
    expect(g.move(at(140))).toEqual([]);
    expect(g.up(at(140), 'primary')).toEqual([]);
    expect(g.cancel()).toEqual([]);
  });

  it('only the main button drags; a moved right-press is nothing', () => {
    const g = new PointerGesture();
    g.down(at(100), 'secondary', 'mia');
    expect(g.move(at(150))).toEqual([]);
    expect(g.up(at(150), 'secondary')).toEqual([]);
  });
});
