import type { PerformanceMachine } from '@agentverse/protocol';
import { MAX_BUTTERFLIES } from './butterfly-placement.js';

export type PerformanceLevel = 'eco' | 'balanced' | 'full';
export type PerformanceChoice = 'automatic' | PerformanceLevel;

export const PERFORMANCE_CHOICES = ['automatic', 'eco', 'balanced', 'full'] as const;

export const PERFORMANCE_LEVELS = {
  full: { activeFps: 60, ambientFps: 20, treeSway: true, shimmerCalm: 1, animatedProps: true, fireFrameScale: 1, fireFlicker: true, weatherParticles: 1, butterflies: MAX_BUTTERFLIES, smoothTreeFade: true },
  balanced: { activeFps: 30, ambientFps: 12, treeSway: true, shimmerCalm: 0.6, animatedProps: true, fireFrameScale: 2, fireFlicker: false, weatherParticles: 0.5, butterflies: MAX_BUTTERFLIES, smoothTreeFade: true },
  eco: { activeFps: 20, ambientFps: 6, treeSway: false, shimmerCalm: 0, animatedProps: false, fireFrameScale: 1, fireFlicker: false, weatherParticles: 0.25, butterflies: 8, smoothTreeFade: false },
} as const;

export type Ambience = (typeof PERFORMANCE_LEVELS)[PerformanceLevel] & { readonly reducedMotion: boolean };

const MIN_PROCESSORS = 8;
const MIN_MEMORY_GB = 8;

/** Missing browser measurements are treated as meeting the thresholds. */
export function chooseLevel(choice: PerformanceChoice, machine: PerformanceMachine): PerformanceLevel {
  if (choice !== 'automatic') return choice;
  if (machine.onBattery) return 'eco';
  return (machine.processors ?? MIN_PROCESSORS) >= MIN_PROCESSORS && (machine.memoryGb ?? MIN_MEMORY_GB) >= MIN_MEMORY_GB
    ? 'full'
    : 'balanced';
}

/** Round up so a nonzero weather effect keeps at least one particle. */
export function particleCount(count: number, fraction: Ambience['weatherParticles']): number {
  return Math.ceil(count * fraction);
}
