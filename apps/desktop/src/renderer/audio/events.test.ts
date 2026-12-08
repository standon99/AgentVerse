import { describe, expect, it } from 'vitest';
import {
  EVENT_VOICES,
  EVENT_VOICES_ECO,
  HAMMER_STRIKE_COLUMN,
  blowLanded,
  claimVoice,
  eventPlacement,
  strikeFrameOf,
  type VoiceSeat,
} from './events.js';

describe('axe, pick and hammer landing', () => {
  const axe = [5, 5, 4, 4, 3, 1, 0, 0, 0, 0].map((col) => ({ col }));
  const hammer = [5, 5, 4, 4, 1, 0, 0, 0, 0].map((col) => ({ col }));

  it('finds the strike column the axe clip inserts, and the hammer lands on its column 1', () => {
    expect(strikeFrameOf(axe)).toBe(4);
    expect(strikeFrameOf(hammer)).toBe(-1);
    expect(strikeFrameOf(hammer, HAMMER_STRIKE_COLUMN)).toBe(4);
  });

  it('fires the hammer once per swing, on the frame where its head is furthest down', () => {
    const memory = { frame: -1 };
    const heard: number[] = [];
    const swing = [0, 1, 2, 3, 4, 5, 6, 7, 8];
    for (const frame of [...swing, ...swing, ...swing]) {
      if (blowLanded(memory, frame, hammer.length, strikeFrameOf(hammer, HAMMER_STRIKE_COLUMN))) heard.push(frame);
    }
    expect(heard).toEqual([4, 4, 4]);
  });

  it('makes no blow once the villager stops swinging', () => {
    const memory = { frame: -1 };
    expect(blowLanded(memory, 3, 9, 4)).toBe(false);
    expect(blowLanded(memory, -1, 9, 4)).toBe(false);
    expect(memory.frame).toBe(-1);
    expect(blowLanded(memory, 5, 9, 4)).toBe(false);
  });

  it('fires once when the shown frame becomes the strike, not on the frames it is held', () => {
    const memory = { frame: -1 };
    const heard: number[] = [];
    for (const frame of [0, 1, 2, 3, 4, 4, 5, 6, 7, 8, 9, 0, 1, 2, 3, 4]) {
      if (blowLanded(memory, frame, axe.length, 4)) heard.push(frame);
    }
    expect(heard).toEqual([4, 4]);
  });

  it('fires once per loop when no strike frame can be named', () => {
    const memory = { frame: -1 };
    let blows = 0;
    for (const frame of [0, 1, 2, 0, 1, 2, 0]) {
      if (blowLanded(memory, frame, 3, -1)) blows += 1;
    }
    expect(blows).toBe(2);
  });

  it('does not fire the opening frame of a swing that has not reached the strike', () => {
    const memory = { frame: -1 };
    expect(blowLanded(memory, 0, 10, 4)).toBe(false);
    expect(blowLanded(memory, 3, 10, 4)).toBe(false);
    expect(blowLanded(memory, 4, 10, 4)).toBe(true);
  });

  it('still hears a blow when a slow redraw skips the strike frame', () => {
    const memory = { frame: -1 };
    expect(blowLanded(memory, 2, 10, 4)).toBe(false);
    expect(blowLanded(memory, 6, 10, 4)).toBe(true);
    expect(blowLanded(memory, 8, 10, 4)).toBe(false);
    expect(blowLanded(memory, 1, 10, 4)).toBe(false);
    expect(blowLanded(memory, 7, 10, 4)).toBe(true);
    expect(blowLanded(memory, 0, 10, 4)).toBe(false);
  });
});

describe('blow placement and voice cap', () => {
  it('is silent off screen, louder in the middle and when zoomed in, and pans with x', () => {
    expect(eventPlacement(-1, 300, 2, 800, 600)).toBeUndefined();
    expect(eventPlacement(400, 700, 2, 800, 600)).toBeUndefined();
    const centre = eventPlacement(400, 300, 2, 800, 600);
    const edge = eventPlacement(0, 300, 2, 800, 600);
    const close = eventPlacement(400, 300, 4, 800, 600);
    const far = eventPlacement(400, 300, 1, 800, 600);
    expect(centre).toEqual({ gain: 1, pan: 0 });
    expect(edge?.pan).toBe(-1);
    expect(edge!.gain).toBeLessThan(centre!.gain);
    expect(close!.gain).toBeGreaterThan(centre!.gain);
    expect(far!.gain).toBeLessThan(centre!.gain);
    expect(eventPlacement(800, 300, 2, 800, 600)?.pan).toBe(1);
  });

  it('keeps at most the cap, dropping a new blow that is not louder than the quietest', () => {
    const seats: VoiceSeat[] = Array.from({ length: EVENT_VOICES }, () => ({ gain: 0, endAt: 0, live: false }));
    for (let i = 0; i < 10; i++) {
      const index = claimVoice(seats, 0.4, EVENT_VOICES, 0);
      if (index >= 0) seats[index] = { gain: 0.4, endAt: 1, live: true };
    }
    expect(seats.filter((seat) => seat.live).length).toBe(EVENT_VOICES);
    expect(claimVoice(seats, 0.4, EVENT_VOICES, 0)).toBe(-1);
    seats[2] = { gain: 0.2, endAt: 1, live: true };
    expect(claimVoice(seats, 0.5, EVENT_VOICES, 0)).toBe(2);
    expect(claimVoice(seats, 0.2, EVENT_VOICES, 0)).toBe(-1);
  });

  it('uses three seats at eco', () => {
    const seats: VoiceSeat[] = Array.from({ length: EVENT_VOICES }, () => ({ gain: 0, endAt: 0, live: false }));
    const taken: number[] = [];
    for (let i = 0; i < 6; i++) {
      const index = claimVoice(seats, 0.5, EVENT_VOICES_ECO, 0);
      if (index >= 0) {
        seats[index] = { gain: 0.5, endAt: 1, live: true };
        taken.push(index);
      }
    }
    expect(taken).toEqual([0, 1, 2]);
  });
});
