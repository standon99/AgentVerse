import { describe, expect, it } from 'vitest';
import { PointerGesture, type Gesture } from './pointer-gesture.js';
import type { PointerListener, ScreenPoint } from './pointer-source.js';
import { HOLD_MS, TOUCH_SLOP, TouchTracker } from './touch-tracker.js';

const at = (x: number, y = 100): ScreenPoint => ({ x, y });

/** A tracker feeding the real gesture rules, as the bindings do, with a hand-run hold timer. */
function setUp(villagerId?: string, takesHold = true) {
  const gesture = new PointerGesture();
  const out: (Gesture | { kind: 'zoom'; at: ScreenPoint; factor: number } | { kind: 'hold' | 'leave' })[] = [];
  let timer: (() => void) | undefined;
  const listener: PointerListener = {
    down: (point, button) => out.push(...gesture.down(point, button, villagerId)),
    move: (point) => out.push(...gesture.move(point)),
    up: (point, button) => out.push(...gesture.up(point, button)),
    cancel: () => out.push(...gesture.abandon()),
    zoom: (point, factor) => out.push({ kind: 'zoom', at: point, factor }),
    hold: () => {
      if (!takesHold) return false;
      out.push(...gesture.abandon(), { kind: 'hold' });
      return true;
    },
    leave: () => out.push({ kind: 'leave' }),
  };
  const touch = new TouchTracker(
    (send) => send(listener),
    (ms, callback) => {
      expect(ms).toBe(HOLD_MS);
      timer = callback;
      return () => (timer = undefined);
    },
  );
  return { touch, out, gesture, waitForHold: () => timer?.(), holding: () => timer !== undefined };
}

describe('TouchTracker', () => {
  it('a tap clicks where it began, even if the finger wanders a little', () => {
    const { touch, out } = setUp();
    touch.down(1, at(100));
    touch.move(1, at(100 + TOUCH_SLOP - 1));
    touch.up(1, at(100 + TOUCH_SLOP - 1));
    expect(out).toEqual([{ kind: 'click', button: 'primary', at: at(100) }, { kind: 'leave' }]);
  });

  it('one finger pans the ground and picks up a villager', () => {
    const ground = setUp();
    ground.touch.down(1, at(100));
    ground.touch.move(1, at(130));
    ground.touch.up(1, at(130));
    expect(ground.out).toEqual([{ kind: 'pan', dx: 30, dy: 0 }, { kind: 'pan-end' }, { kind: 'leave' }]);

    const villager = setUp('mia');
    villager.touch.down(1, at(100));
    villager.touch.move(1, at(130));
    villager.touch.up(1, at(140));
    expect(villager.out.map((g) => g.kind)).toEqual(['pick', 'carry', 'drop', 'leave']);
  });

  it('two fingers zoom around their middle by how far apart they move', () => {
    const { touch, out } = setUp();
    touch.down(1, at(100));
    touch.down(2, at(200));
    touch.move(1, at(50));
    touch.move(2, at(250));
    const zooms = out.filter((g) => g.kind === 'zoom');
    expect(zooms.map((z) => z.factor).reduce((a, b) => a * b, 1)).toBeCloseTo(2);
    expect(zooms.at(-1)?.at).toEqual(at(150));
  });

  it('a second finger puts a carried villager back, then drags the map even from on top of one', () => {
    const { touch, out, gesture } = setUp('mia');
    touch.down(1, at(100));
    touch.move(1, at(130));
    touch.down(2, at(230));
    expect(out.map((g) => g.kind)).toEqual(['pick', 'carry', 'cancel-carry']);
    touch.move(1, at(150));
    touch.move(2, at(250));
    expect(out.filter((g) => g.kind === 'pan').reduce((sum, g) => sum + g.dx, 0)).toBe(20);
    expect(out.some((g) => g.kind === 'click' || g.kind === 'drop')).toBe(false);
    expect(gesture.carrying).toBe(false);
  });

  it('lifting one of two fingers goes on dragging without a jump', () => {
    const { touch, out } = setUp();
    touch.down(1, at(100));
    touch.down(2, at(200));
    touch.up(1, at(100));
    out.length = 0;
    touch.move(2, at(220));
    touch.up(2, at(220));
    expect(out).toEqual([{ kind: 'pan', dx: 20, dy: 0 }, { kind: 'pan-end' }, { kind: 'leave' }]);
  });

  it('a finger held still asks for the menu once, and lifting it then does nothing', () => {
    const { touch, out, waitForHold } = setUp('mia');
    touch.down(1, at(100));
    waitForHold();
    touch.move(1, at(160));
    touch.up(1, at(160));
    expect(out).toEqual([{ kind: 'hold' }, { kind: 'leave' }]);
    touch.down(1, at(100));
    touch.up(1, at(100));
    expect(out.at(-2)).toEqual({ kind: 'click', button: 'primary', at: at(100) });
  });

  it('moving or lifting gives up the hold, and one nobody takes leaves the press alone', () => {
    const moved = setUp();
    moved.touch.down(1, at(100));
    moved.touch.move(1, at(130));
    expect(moved.holding()).toBe(false);

    const refused = setUp(undefined, false);
    refused.touch.down(1, at(100));
    refused.waitForHold();
    refused.touch.up(1, at(100));
    expect(refused.out[0]).toEqual({ kind: 'click', button: 'primary', at: at(100) });
  });

  it('a touch the system takes away puts a carried villager back', () => {
    const { touch, out, gesture } = setUp('mia');
    touch.down(1, at(100));
    touch.move(1, at(130));
    touch.cancel(1);
    expect(out.map((g) => g.kind)).toEqual(['pick', 'carry', 'cancel-carry', 'leave']);
    expect(gesture.pressed).toBe(false);
  });
});
