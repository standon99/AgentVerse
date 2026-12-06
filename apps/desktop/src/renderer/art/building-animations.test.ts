import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { animationFrame, animationPhase, animationRect } from './building-animations.js';

it('matches the pipeline frame and rectangle at boundaries, wraps and large times', async () => {
  const runtime = resolve(import.meta.dirname, '../../../../../tools/asset-pipeline/runtime/building-animations.mjs');
  const reference = await import(/* @vite-ignore */ pathToFileURL(runtime).href) as {
    animationFrame: typeof animationFrame;
    animationRect: typeof animationRect;
  };
  const animation = { frames: 4, frameSize: [17, 15] as const, frameMs: 180 };
  for (const time of [-181, -1, 0, 179, 180, 360, 719, 720, 900, 1_800_000_001]) {
    const index = animationFrame(animation, time);
    expect(index).toBe(reference.animationFrame(animation, time));
    expect(animationRect(animation, index)).toEqual(reference.animationRect(animation, index));
  }
});

it('gives feature and animation pairs stable frame phases with a spread across the strip', () => {
  const phase = animationPhase('keep-1', 'flag', 4);
  expect(phase).toBe(animationPhase('keep-1', 'flag', 4));
  expect(animationPhase('keep-1', 'banner', 13)).not.toBe(animationPhase('keep-1', 'flag', 13));
  const phases = Array.from({ length: 20 }, (_, index) => animationPhase(`keep-${index}`, 'flag', 4));
  expect(new Set(phases)).toEqual(new Set([0, 1, 2, 3]));
  expect(animationPhase('keep-1', 'flag', 1)).toBe(0);
});
