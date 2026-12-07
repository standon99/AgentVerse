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

  it('the middle button pans from anywhere, even over a villager', () => {
    const g = new PointerGesture();
    g.down(at(100), 'middle', 'mia');
    expect(g.move(at(120))).toEqual([{ kind: 'pan', dx: 20, dy: 0 }]);
    expect(g.up(at(120), 'middle')).toEqual([{ kind: 'pan-end' }]);
  });
});

describe('PointerGesture in the map editor', () => {
  it('a drawing press starts at once, follows every move and ends on release, even with no movement', () => {
    const g = new PointerGesture();
    expect(g.down(at(100), 'primary', undefined, 'draw')).toEqual([{ kind: 'draw-start', at: at(100) }]);
    expect(g.move(at(101))).toEqual([{ kind: 'draw-move', at: at(101) }]);
    expect(g.cancellable).toBe(true);
    expect(g.up(at(140), 'primary')).toEqual([{ kind: 'draw-end', at: at(140) }]);
    g.down(at(100), 'primary', undefined, 'draw');
    expect(g.up(at(100), 'primary')).toEqual([{ kind: 'draw-end', at: at(100) }]);
  });

  it('drawing wins over a villager under the press, and Escape calls it off', () => {
    const g = new PointerGesture();
    g.down(at(100), 'primary', 'mia', 'draw');
    expect(g.move(at(160))).toEqual([{ kind: 'draw-move', at: at(160) }]);
    expect(g.cancel()).toEqual([{ kind: 'cancel-draw' }]);
    expect(g.up(at(160), 'primary')).toEqual([]);
  });

  it('a press on a feature lifts it only after the slop; before that a release is a click', () => {
    const g = new PointerGesture();
    g.down(at(100), 'primary', undefined, 'grab');
    expect(g.move(at(102))).toEqual([]);
    expect(g.up(at(102), 'primary')).toEqual([{ kind: 'click', button: 'primary', at: at(102) }]);
    g.down(at(100), 'primary', undefined, 'grab');
    expect(g.move(at(110))).toEqual([
      { kind: 'grab', at: at(100) },
      { kind: 'grab-move', at: at(110) },
    ]);
    expect(g.cancellable).toBe(true);
    expect(g.move(at(130))).toEqual([{ kind: 'grab-move', at: at(130) }]);
    expect(g.up(at(131), 'primary')).toEqual([{ kind: 'grab-drop', at: at(131) }]);
  });

  it('Escape calls off a lift, and a secondary press never grabs or draws', () => {
    const g = new PointerGesture();
    g.down(at(100), 'primary', undefined, 'grab');
    g.move(at(120));
    expect(g.cancel()).toEqual([{ kind: 'cancel-grab' }]);
    expect(g.up(at(120), 'primary')).toEqual([]);
    expect(g.down(at(100), 'secondary', undefined, 'draw')).toEqual([]);
    expect(g.move(at(150))).toEqual([]);
  });

  it('right-click during a draw cancels the stroke', () => {
    const g = new PointerGesture();
    expect(g.down(at(100), 'primary', undefined, 'draw')).toEqual([{ kind: 'draw-start', at: at(100) }]);
    expect(g.move(at(140))).toEqual([{ kind: 'draw-move', at: at(140) }]);
    expect(g.down(at(140), 'secondary', undefined)).toEqual([{ kind: 'cancel-draw' }]);
    expect(g.up(at(140), 'primary')).toEqual([]);
  });

  it('picks an animal up when it is dragged, and a plain click on one is just a click', () => {
    const gesture = new PointerGesture();
    gesture.down({ x: 10, y: 10 }, 'primary', undefined, undefined, 'a1');
    expect(gesture.move({ x: 30, y: 10 })).toEqual([{ kind: 'pick-animal', animalId: 'a1', at: { x: 10, y: 10 } }, { kind: 'carry', at: { x: 30, y: 10 } }]);
    expect(gesture.up({ x: 40, y: 12 }, 'primary')).toEqual([{ kind: 'drop', at: { x: 40, y: 12 } }]);
    gesture.down({ x: 10, y: 10 }, 'primary', undefined, undefined, 'a1');
    expect(gesture.up({ x: 11, y: 10 }, 'primary')).toEqual([{ kind: 'click', button: 'primary', at: { x: 11, y: 10 } }]);
  });

  it('lets Escape put a carried animal back', () => {
    const gesture = new PointerGesture();
    gesture.down({ x: 10, y: 10 }, 'primary', undefined, undefined, 'a1');
    gesture.move({ x: 50, y: 10 });
    expect(gesture.cancel()).toEqual([{ kind: 'cancel-carry' }]);
  });
});
