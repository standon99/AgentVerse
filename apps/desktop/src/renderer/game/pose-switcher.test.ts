import { describe, expect, it } from 'vitest';
import type { GameAnimation } from '../art/manifest.js';
import { PoseSwitcher, POSE_HOLD_MAX_MS, choosePose, type PoseChoice } from './villager-animator.js';

const ANIMATIONS: Record<string, GameAnimation> = {
  idle: { frameSize: 64, frameMs: 400, loop: true, frames: [{ base: 'idle', col: 0 }, { base: 'idle', col: 0 }, { base: 'idle', col: 1 }] },
  walk: { frameSize: 64, frameMs: 100, loop: true, frames: Array.from({ length: 8 }, (_, i) => ({ base: 'walk', col: i + 1 })) },
  tool_axe: { frameSize: 128, frameMs: 90, loop: true, tool: 'tool_axe', frames: [5, 4, 3].map((col) => ({ base: 'slash', col, toolCol: col })) },
};

function pick(switcher: PoseSwitcher, nowMs: number, moving: boolean, chopping = false): PoseChoice {
  const out: PoseChoice = { animation: '', tool: null, direction: 's', frame: 0 };
  choosePose({ nowMs, moving, facing: 's', action: chopping ? { actionId: 'chop_tree', animation: 'chop', startMs: 0 } : null, agent: 'none', hopStartMs: null, seed: 0 }, ANIMATIONS, out);
  switcher.apply(out, ANIMATIONS, nowMs);
  return out;
}

describe('PoseSwitcher', () => {
  it('keeps the frame on screen until it has run its time, then switches', () => {
    const switcher = new PoseSwitcher();
    expect(pick(switcher, 1000, true).animation).toBe('walk');
    // The walk stops 30 ms into a 100 ms frame: the walk frame stays for the rest of it.
    expect(pick(switcher, 1030, false).animation).toBe('walk');
    expect(pick(switcher, 1090, false).animation).toBe('walk');
    expect(pick(switcher, 1100, false).animation).toBe('idle');
  });

  it('never holds longer than the cap, even on a long frame', () => {
    const switcher = new PoseSwitcher();
    pick(switcher, 1000, false);
    expect(pick(switcher, 1000 + POSE_HOLD_MAX_MS - 1, false, true).animation).toBe('idle');
    expect(pick(switcher, 1000 + POSE_HOLD_MAX_MS, false, true).animation).toBe('tool_axe');
  });

  it('starts walking at once', () => {
    const switcher = new PoseSwitcher();
    pick(switcher, 1000, false);
    expect(pick(switcher, 1010, true).animation).toBe('walk');
  });
});

describe('idle breathing', () => {
  it('plays the idle frames, each villager on its own beat', () => {
    const frames = (seed: number): number[] => {
      const out: PoseChoice = { animation: '', tool: null, direction: 's', frame: 0 };
      return Array.from({ length: 12 }, (_, i) => choosePose({ nowMs: i * 400, moving: false, facing: 's', action: null, agent: 'none', hopStartMs: null, seed }, ANIMATIONS, out).frame);
    };
    expect(new Set(frames(0)).size).toBe(3);
    expect(frames(0)).not.toEqual(frames(7));
  });
});
