/**
 * Pure decisions for blow sounds: when an axe, pick or hammer lands, how loud a blow is
 * from where it sits on screen, and which of a limited number of voices it takes.
 */

export const EVENT_VOICES = 6;
export const EVENT_VOICES_ECO = 3;

/** Each blow's pitch is multiplied by a factor inside 1 ± this. */
export const PITCH_SPREAD = 0.06;
/** Zoom at which a blow in the middle of the view is unity gain. */
export const ZOOM_REFERENCE = 2;

/**
 * Slash-sheet column where the weapon meets the target. The axe and pick
 * animation inserts this column between the wind-up and the follow-through.
 */
export const STRIKE_COLUMN = 3;
/**
 * The hammer swing leaves that column out. Its head is furthest down on column 1, the first
 * frame after the sweep down from the raised columns 5 and 4, so that is where it meets the work.
 */
export const HAMMER_STRIKE_COLUMN = 1;

/** Index of the landing frame, or -1 when the clip has no such column (fire once per loop instead). */
export function strikeFrameOf(frames: readonly { readonly col: number }[], column: number = STRIKE_COLUMN): number {
  return frames.findIndex((frame) => frame.col === column);
}

export interface BlowMemory {
  /** Last frame index seen, or -1 when this villager is not mid-swing. */
  frame: number;
}

/**
 * True on the frame a blow lands. With a known strike frame, that is the
 * transition onto or past it (including opening already on it). Without one, the
 * frame index wrapping back to the start of the loop is the blow.
 */
export function blowLanded(memory: BlowMemory, frame: number, frameCount: number, strike: number): boolean {
  if (frameCount <= 0 || frame < 0) {
    memory.frame = -1;
    return false;
  }
  const previous = memory.frame;
  memory.frame = frame;
  if (previous < 0) return strike >= 0 && frame === strike;
  if (strike >= 0) {
    // A slow redraw may skip the strike frame, so passing it counts as landing it.
    if (frame >= previous) return previous < strike && frame >= strike;
    return previous < strike || frame >= strike;
  }
  return frame < previous;
}

export interface EventMix {
  readonly gain: number;
  readonly pan: number;
}

/**
 * Loudness and pan of one on-screen blow. Undefined off screen, so the caller
 * stays silent. Unity is the middle of the view at `ZOOM_REFERENCE`; the edges
 * are quieter and the sides follow the horizontal position. Zooming in raises
 * it, up to a small cap so a close view cannot clip on its own.
 */
export function eventPlacement(x: number, y: number, zoom: number, viewWidth: number, viewHeight: number): EventMix | undefined {
  if (!(viewWidth > 0) || !(viewHeight > 0)) return undefined;
  if (x < 0 || y < 0 || x > viewWidth || y > viewHeight) return undefined;
  const nx = (x / viewWidth) * 2 - 1;
  const ny = (y / viewHeight) * 2 - 1;
  const radial = Math.hypot(nx, ny) / Math.SQRT2;
  const place = 1 - radial * 0.6;
  const zoomGain = Math.min(1.15, Math.max(0.35, zoom / ZOOM_REFERENCE));
  return { gain: place * zoomGain, pan: Math.max(-1, Math.min(1, nx)) };
}

export interface VoiceSeat {
  gain: number;
  endAt: number;
  live: boolean;
}

/**
 * The seat a new blow may take, or -1 when the request is the one to drop.
 * A free seat is used while fewer than `cap` are sounding. At the cap, a
 * strictly louder request replaces the quietest one sounding.
 */
export function claimVoice(seats: readonly VoiceSeat[], gain: number, cap: number, now: number): number {
  let free = -1;
  let live = 0;
  let quietAt = -1;
  let quietGain = Number.POSITIVE_INFINITY;
  for (let i = 0; i < seats.length; i++) {
    const seat = seats[i];
    if (!seat) continue;
    const alive = seat.live && seat.endAt > now;
    if (!alive) {
      if (free < 0) free = i;
      continue;
    }
    live += 1;
    if (seat.gain < quietGain) {
      quietGain = seat.gain;
      quietAt = i;
    }
  }
  if (live < cap) return free;
  if (quietAt >= 0 && gain > quietGain) return quietAt;
  return -1;
}
