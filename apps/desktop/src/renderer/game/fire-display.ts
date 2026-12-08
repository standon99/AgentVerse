import type { DayPhaseName, WeatherName } from '@agentverse/protocol';
import { animationFrame } from '../art/building-animations.js';
import type { Ambience } from './performance.js';

export function campfireLit(weather: WeatherName, phase: DayPhaseName, inUse: boolean): boolean {
  return weather !== 'rain' && weather !== 'storm' && (inUse || phase === 'dusk' || phase === 'night');
}

export function fireFrame(ambience: Ambience, frames: number, frameMs: number, now: number, phase: number): number {
  if (!ambience.animatedProps || ambience.reducedMotion) return 0;
  const interval = frameMs * ambience.fireFrameScale;
  return animationFrame({ frames, frameMs: interval }, now + phase * interval);
}

const FLICKER = [0.96, 1.07, 1.12, 1.03, 0.94, 0.88, 0.93, 1.01];

export function fireGlow(ambience: Ambience, frame: number, phase: DayPhaseName, forge: boolean): number {
  const dark = phase === 'dusk' || phase === 'night';
  const level = forge ? (dark ? 0.85 : 0.45) : dark ? 0.75 : 0;
  const flicker = ambience.fireFlicker && !ambience.reducedMotion ? FLICKER[frame % FLICKER.length] ?? 1 : 1;
  return level * flicker;
}
