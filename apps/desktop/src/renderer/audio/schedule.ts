/**
 * Pure decisions for the ambient sounds: which bird chirps and cricket bursts
 * fall in a look-ahead window. Randomness is a seeded source the caller owns,
 * so a test can replay a window exactly.
 */

/** How far ahead of the audio clock notes are booked, in seconds. One clock, not one timer per note. */
export const LOOKAHEAD_SEC = 0.3;

export const BIRD_VOICES = 4;
export const BIRD_VOICES_ECO = 2;
export const CRICKET_VOICES = 3;
export const CRICKET_VOICES_ECO = 2;

/** Gaps between bird phrases at pace 1, in seconds. Dawn divides these by its pace. */
export const PHRASE_GAP_MIN = 2;
export const PHRASE_GAP_MAX = 8;
/** A single chirp stays under this, so a phrase never becomes a tone. */
export const CHIRP_MAX_SEC = 0.12;

export const CRICKET_BURST_SEC = 0.5;
export const CRICKET_REST_MIN = 0.16;
export const CRICKET_REST_MAX = 0.45;

export interface Chirp {
  time: number;
  fromHz: number;
  toHz: number;
  duration: number;
  pan: number;
  gain: number;
  bird: number;
}

export interface CricketBurst {
  time: number;
  freqHz: number;
  pulseHz: number;
  duration: number;
  pan: number;
  gain: number;
  cricket: number;
}

/** Pitch band and stereo seat of one bird. Every band sits inside 1.5 to 3.6 kHz: higher than that the chirps turn piercing. */
export const BIRD_BANDS: readonly { readonly lo: number; readonly hi: number; readonly pan: number }[] = [
  { lo: 1500, hi: 2500, pan: -0.45 },
  { lo: 1900, hi: 3000, pan: -0.15 },
  { lo: 1650, hi: 2750, pan: 0.2 },
  { lo: 2300, hi: 3600, pan: 0.5 },
];

/** Two or three crickets, a few hundred hertz apart and panned apart, all between 2.4 and 3 kHz. */
export const CRICKETS: readonly { readonly freq: number; readonly pan: number }[] = [
  { freq: 2450, pan: -0.48 },
  { freq: 2680, pan: 0.06 },
  { freq: 2920, pan: 0.52 },
];

/** Peak gain of one chirp before the birds' ambient level scales it. Kept low: a garden, not an alarm. */
export const CHIRP_GAIN = 0.3;
/** Peak gain of one cricket burst before the ambient level scales it. */
export const CRICKET_GAIN = 0.1;

export function blankChirp(): Chirp {
  return { time: 0, fromHz: 0, toHz: 0, duration: 0, pan: 0, gain: 0, bird: 0 };
}

export function blankBurst(): CricketBurst {
  return { time: 0, freqHz: 0, pulseHz: 0, duration: 0, pan: 0, gain: 0, cricket: 0 };
}

export interface BirdPlan {
  nextAt: number[];
  primed: boolean;
}

export interface CricketPlan {
  nextAt: number[];
  primed: boolean;
}

export function freshBirdPlan(): BirdPlan {
  return { nextAt: [0, 0, 0, 0], primed: false };
}

export function freshCricketPlan(): CricketPlan {
  return { nextAt: [0, 0, 0], primed: false };
}

function phraseGap(random: () => number, pace: number): number {
  return (PHRASE_GAP_MIN + random() * (PHRASE_GAP_MAX - PHRASE_GAP_MIN)) / pace;
}

/**
 * Fills `out` with the chirps that start in `[from, until)`. Phrases already
 * started are not repeated: the plan remembers when each bird speaks next.
 * Returns how many chirps were written. `pace` and `level` come from the ambient blend.
 */
export function planBirds(
  plan: BirdPlan,
  random: () => number,
  from: number,
  until: number,
  voices: number,
  pace: number,
  level: number,
  out: Chirp[],
): number {
  if (!(pace > 0) || !(level > 0) || voices <= 0 || until <= from) return 0;
  const count = Math.min(BIRD_VOICES, voices);
  if (!plan.primed) {
    for (let i = 0; i < BIRD_VOICES; i++) plan.nextAt[i] = from + 0.05 + random() * 0.25 + i * 0.2;
    plan.primed = true;
  }
  let n = 0;
  for (let bird = 0; bird < count; bird++) {
    let guard = 0;
    while ((plan.nextAt[bird] ?? 0) < until && guard < 4) {
      guard += 1;
      const start = plan.nextAt[bird] ?? from;
      if (start < from) {
        plan.nextAt[bird] = from + phraseGap(random, pace);
        continue;
      }
      const band = BIRD_BANDS[bird] ?? BIRD_BANDS[0]!;
      const chirps = 2 + Math.floor(random() * 4);
      let time = start;
      let filled = false;
      for (let c = 0; c < chirps; c++) {
        const slot = out[n];
        if (!slot) {
          filled = true;
          break;
        }
        const fromHz = band.lo + random() * (band.hi - band.lo);
        let toHz = band.lo + random() * (band.hi - band.lo);
        if (Math.abs(toHz - fromHz) < 150) toHz = Math.min(band.hi, fromHz + 350);
        const duration = Math.min(CHIRP_MAX_SEC - 0.005, 0.04 + random() * 0.07);
        slot.time = time;
        slot.fromHz = fromHz;
        slot.toHz = Math.max(band.lo, Math.min(band.hi, toHz));
        slot.duration = duration;
        slot.pan = band.pan;
        slot.gain = CHIRP_GAIN * level * (0.75 + random() * 0.5);
        slot.bird = bird;
        n += 1;
        time += duration;
        if (c < chirps - 1) time += 0.03 + random() * 0.045;
      }
      plan.nextAt[bird] = time + phraseGap(random, pace);
      if (filled) return n;
    }
  }
  return n;
}

/** Fills `out` with cricket bursts that start in `[from, until)`. */
export function planCrickets(
  plan: CricketPlan,
  random: () => number,
  from: number,
  until: number,
  voices: number,
  level: number,
  out: CricketBurst[],
): number {
  if (!(level > 0) || voices <= 0 || until <= from) return 0;
  const count = Math.min(CRICKET_VOICES, voices);
  if (!plan.primed) {
    for (let i = 0; i < CRICKET_VOICES; i++) plan.nextAt[i] = from + i * 0.2;
    plan.primed = true;
  }
  let n = 0;
  for (let cricket = 0; cricket < count; cricket++) {
    let guard = 0;
    while ((plan.nextAt[cricket] ?? 0) < until && guard < 4) {
      guard += 1;
      const start = plan.nextAt[cricket] ?? from;
      if (start < from) {
        plan.nextAt[cricket] = from + CRICKET_REST_MIN + random() * (CRICKET_REST_MAX - CRICKET_REST_MIN);
        continue;
      }
      const slot = out[n];
      const base = CRICKETS[cricket] ?? CRICKETS[0]!;
      if (!slot) return n;
      slot.time = start;
      slot.freqHz = base.freq * (0.985 + random() * 0.03);
      slot.pulseHz = 30 + Math.floor(random() * 21);
      slot.duration = CRICKET_BURST_SEC;
      slot.pan = base.pan;
      slot.gain = CRICKET_GAIN * level;
      slot.cricket = cricket;
      n += 1;
      plan.nextAt[cricket] = start + CRICKET_BURST_SEC + CRICKET_REST_MIN + random() * (CRICKET_REST_MAX - CRICKET_REST_MIN);
    }
  }
  return n;
}
