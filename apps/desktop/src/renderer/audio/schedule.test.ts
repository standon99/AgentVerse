import { describe, expect, it } from 'vitest';
import { seededRandom } from '../game/weather-model.js';
import {
  CHIRP_GAIN,
  CRICKET_GAIN,
  BIRD_BANDS,
  BIRD_VOICES_ECO,
  CHIRP_MAX_SEC,
  CRICKET_BURST_SEC,
  CRICKET_REST_MAX,
  CRICKET_REST_MIN,
  CRICKET_VOICES_ECO,
  LOOKAHEAD_SEC,
  PHRASE_GAP_MAX,
  PHRASE_GAP_MIN,
  freshBirdPlan,
  freshCricketPlan,
  planBirds,
  planCrickets,
  type Chirp,
  type CricketBurst,
} from './schedule.js';

function blankChirps(): Chirp[] {
  return Array.from({ length: 32 }, () => ({ time: 0, fromHz: 0, toHz: 0, duration: 0, pan: 0, gain: 0, bird: 0 }));
}

function blankBursts(): CricketBurst[] {
  return Array.from({ length: 8 }, () => ({ time: 0, freqHz: 0, pulseHz: 0, duration: 0, pan: 0, gain: 0, cricket: 0 }));
}

/** The same look-ahead the engine uses, so a note is booked once. */
function collectBirds(seed: number, seconds: number, pace: number, voices: number, level = 1): Chirp[] {
  const plan = freshBirdPlan();
  const random = seededRandom(seed);
  const out = blankChirps();
  const notes: Chirp[] = [];
  for (let from = 0; from < seconds; from += LOOKAHEAD_SEC) {
    const n = planBirds(plan, random, from, Math.min(seconds, from + LOOKAHEAD_SEC), voices, pace, level, out);
    for (let i = 0; i < n; i++) notes.push({ ...out[i]! });
  }
  return notes;
}

function collectCrickets(seed: number, seconds: number, voices: number, level = 1): CricketBurst[] {
  const plan = freshCricketPlan();
  const random = seededRandom(seed);
  const out = blankBursts();
  const notes: CricketBurst[] = [];
  for (let from = 0; from < seconds; from += LOOKAHEAD_SEC) {
    const n = planCrickets(plan, random, from, Math.min(seconds, from + LOOKAHEAD_SEC), voices, level, out);
    for (let i = 0; i < n; i++) notes.push({ ...out[i]! });
  }
  return notes;
}

function phrases(notes: readonly Chirp[], bird: number): Chirp[][] {
  const groups: Chirp[][] = [];
  for (const note of notes) {
    if (note.bird !== bird) continue;
    const group = groups[groups.length - 1];
    const prev = group?.[group.length - 1];
    if (!group || !prev || note.time > prev.time + prev.duration + 0.4) groups.push([note]);
    else group.push(note);
  }
  return groups;
}

describe('bird scheduler', () => {
  it('is exact for a seed, and books nothing while silent', () => {
    expect(collectBirds(3, 12, 1, 4)).toEqual(collectBirds(3, 12, 1, 4));
    expect(collectBirds(3, 12, 1, 4)).not.toEqual(collectBirds(4, 12, 1, 4));
    expect(collectBirds(3, 12, 0, 4)).toEqual([]);
    expect(collectBirds(3, 12, 1, 4, 0)).toEqual([]);
  });

  it('keeps chirps short, inside 1.5 to 3.6 kHz, in phrases of 2 to 5, with gaps of 2 to 8 seconds', () => {
    const notes = collectBirds(11, 40, 1, 4, 0.55);
    expect(notes.length).toBeGreaterThan(8);
    for (const note of notes) {
      expect(note.duration).toBeGreaterThanOrEqual(0.04);
      expect(note.duration).toBeLessThan(CHIRP_MAX_SEC);
      expect(note.fromHz).toBeGreaterThanOrEqual(1500);
      expect(note.fromHz).toBeLessThanOrEqual(3600);
      expect(note.toHz).toBeGreaterThanOrEqual(1500);
      expect(note.toHz).toBeLessThanOrEqual(3600);
      expect(note.pan).toBe(BIRD_BANDS[note.bird]?.pan);
      expect(note.gain).toBeGreaterThan(0);
      expect(note.gain).toBeLessThanOrEqual(CHIRP_GAIN * 0.55 * 1.25);
    }
    for (let bird = 0; bird < 4; bird++) {
      const groups = phrases(notes, bird);
      expect(groups.length).toBeGreaterThan(1);
      for (const group of groups) expect(group.length).toBeGreaterThanOrEqual(2);
      for (const group of groups) expect(group.length).toBeLessThanOrEqual(5);
      for (let i = 1; i < groups.length; i++) {
        const prev = groups[i - 1]!;
        const last = prev[prev.length - 1]!;
        const gap = groups[i]![0]!.time - (last.time + last.duration);
        expect(gap).toBeGreaterThanOrEqual(PHRASE_GAP_MIN - 1e-9);
        expect(gap).toBeLessThanOrEqual(PHRASE_GAP_MAX + 1e-9);
      }
    }
  });

  it('is busier at dawn and uses fewer voices at eco', () => {
    const day = collectBirds(5, 30, 1, 4);
    const dawn = collectBirds(5, 30, 1.75, 4);
    expect(dawn.length).toBeGreaterThan(day.length);
    const eco = collectBirds(5, 20, 1, BIRD_VOICES_ECO);
    expect(eco.every((note) => note.bird < BIRD_VOICES_ECO)).toBe(true);
    expect(eco.some((note) => note.bird === 0)).toBe(true);
  });
});

describe('cricket scheduler', () => {
  it('pulses between 2.4 and 3 kHz for half a second, with a short rest, and is exact for a seed', () => {
    const notes = collectCrickets(9, 20, 3, 0.8);
    expect(notes).toEqual(collectCrickets(9, 20, 3, 0.8));
    expect(collectCrickets(9, 10, 3, 0)).toEqual([]);
    expect(notes.length).toBeGreaterThan(6);
    for (const note of notes) {
      expect(note.freqHz).toBeGreaterThanOrEqual(2400);
      expect(note.freqHz).toBeLessThanOrEqual(3000);
      expect(note.pulseHz).toBeGreaterThanOrEqual(30);
      expect(note.pulseHz).toBeLessThanOrEqual(50);
      expect(note.duration).toBe(CRICKET_BURST_SEC);
      expect(note.gain).toBeCloseTo(CRICKET_GAIN * 0.8);
    }
    for (let cricket = 0; cricket < 3; cricket++) {
      const mine = notes.filter((note) => note.cricket === cricket);
      expect(mine.length).toBeGreaterThan(1);
      for (let i = 1; i < mine.length; i++) {
        const rest = mine[i]!.time - (mine[i - 1]!.time + CRICKET_BURST_SEC);
        expect(rest).toBeGreaterThanOrEqual(CRICKET_REST_MIN - 1e-9);
        expect(rest).toBeLessThanOrEqual(CRICKET_REST_MAX + 1e-9);
      }
    }
    const eco = collectCrickets(9, 10, CRICKET_VOICES_ECO);
    expect(eco.every((note) => note.cricket < CRICKET_VOICES_ECO)).toBe(true);
  });
});
