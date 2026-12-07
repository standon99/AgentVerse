import { describe, expect, it } from 'vitest';
import type { MovementPlan, WorldView } from '@agent-village/protocol';
import type { GameAnimation } from '../art/manifest.js';
import { choosePose, type AnimatorInput, type PoseChoice } from './villager-animator.js';
import { VillagerMotion } from './villager-motion.js';
import { WorldState } from './world-state.js';

/**
 * A villager shows an action's picture only between the action's started and ended events, and
 * faces the way the started event says. These reproduce what the owner saw: a villager casting a
 * rod in a forest clearing with no water near. The simulation now stands a fisher on the bank
 * facing the water; the view turned it back the way it had walked.
 */

const walkEast = (): MovementPlan => ({ startMs: 0, from: { x: 4, y: 4 }, steps: [{ x: 5, y: 4, atMs: 450 }, { x: 6, y: 4, atMs: 900 }] });

describe('a villager turning to face the target as an action starts', () => {
  it('still faces the target when the event arrives while the last step is still being drawn', () => {
    const motion = new VillagerMotion(4, 4, 's', walkEast());
    // The core says it arrived at 900 ms and began to fish facing north (the water); the view's
    // clock estimate is a little behind and is still drawing the last step.
    motion.face('n');
    expect(motion.sample(700)).toMatchObject({ moving: true });
    const arrived = motion.sample(1200);
    expect(arrived).toMatchObject({ x: 6, y: 4, moving: false });
    expect(arrived.facing).toBe('n');
  });

  it('turns back the way the new walk goes when a walk follows', () => {
    const motion = new VillagerMotion(4, 4, 's', walkEast());
    motion.face('n');
    motion.setPlan({ startMs: 1300, from: { x: 6, y: 4 }, steps: [{ x: 6, y: 5, atMs: 1750 }] }, 1300);
    expect(motion.sample(1500).facing).toBe('s');
  });
});

const world: WorldView = {
  seed: '1',
  width: 12,
  height: 12,
  timeMs: 0,
  dayPhase: 'day',
  weather: 'clear',
  weatherHeld: false,
  mode: 'creative',
  resources: { wood: 0, stone: 0 },
  ground: Array.from({ length: 144 }, () => 'grass'),
  water: Array.from({ length: 144 }, () => 0),
  features: [],
  villagers: [{ id: 'mia', name: 'Mia', x: 4, y: 4, facing: 's', movement: walkEast(), action: null, task: null, busy: false, held: false }],
  animals: [],
  featureKinds: [],
  centre: { x: 6, y: 6 },
};

describe('WorldState and an action that starts as the walk ends', () => {
  it('faces the way the event says once the walk is over, and shows no action after it ends', () => {
    let local = 0;
    const state = new WorldState(() => local);
    state.load(world);
    local = 700;
    state.apply({
      timeMs: 700,
      changes: [{ type: 'action-started', villagerId: 'mia', action: { actionId: 'fish', animation: 'fish', startMs: 700, durationMs: 20_000, facing: 'n', target: { x: 6, y: 3 } } }],
    });
    local = 1500;
    const track = state.villager('mia');
    expect(track?.action?.actionId).toBe('fish');
    expect(track?.motion.sample(1500).facing).toBe('n');
    state.apply({ timeMs: 1500, changes: [{ type: 'action-ended', villagerId: 'mia', actionId: 'fish', outcome: 'cancelled', text: 'stopped' }] });
    expect(state.villager('mia')?.action).toBeNull();
  });
});

const ANIMATIONS: Record<string, GameAnimation> = {
  idle: { frameSize: 64, frameMs: 400, loop: true, frames: [{ base: 'idle', col: 0 }, { base: 'idle', col: 1 }] },
  walk: { frameSize: 64, frameMs: 100, loop: true, frames: [{ base: 'walk', col: 0 }, { base: 'walk', col: 1 }] },
  sit: { frameSize: 64, frameMs: 1000, loop: false, poses: true, frames: [{ base: 'sit', col: 0 }, { base: 'sit', col: 1 }, { base: 'sit', col: 2 }] },
  emote: { frameSize: 64, frameMs: 500, loop: false, poses: true, frames: [{ base: 'emote', col: 0 }, { base: 'emote', col: 1 }, { base: 'emote', col: 2 }] },
  hop: { frameSize: 64, frameMs: 90, loop: false, frames: [{ base: 'hop', col: 0 }, { base: 'hop', col: 1 }] },
  watering: { frameSize: 64, frameMs: 150, loop: false, frames: [{ base: 'watering', col: 0 }, { base: 'watering', col: 1 }] },
  tool_axe: { frameSize: 128, frameMs: 90, loop: true, tool: 'tool_axe', frames: [{ base: 'slash', col: 0, toolCol: 0 }, { base: 'slash', col: 1, toolCol: 1 }] },
  tool_hammer: { frameSize: 128, frameMs: 90, loop: true, tool: 'tool_hammer', frames: [{ base: 'slash', col: 0, toolCol: 0 }, { base: 'slash', col: 1, toolCol: 1 }] },
  tool_rod: { frameSize: 128, frameMs: 120, loop: false, tool: 'tool_rod', frames: [{ base: 'rod', col: 0, toolCol: 0 }, { base: 'rod', col: 1, toolCol: 1 }] },
};
const CLIPS = {
  chop: { animation: 'tool_axe', tool: 'tool.axe' },
  fish: { animation: 'tool_rod', tool: 'tool.fishing_rod' },
  water: { animation: 'watering', tool: 'tool.watering_can' },
  mine: { animation: 'tool_axe', tool: 'tool.pickaxe' },
  draw_water: { animation: 'watering', tool: null },
  tend_animals: { animation: 'watering', tool: null },
  read: { animation: 'sit', tool: null, pose: 1, prop: 'book' },
  sit_bench: { animation: 'sit', tool: null, pose: 2 },
  watch_water: { animation: 'idle', tool: null },
  browse_market: { animation: 'emote', tool: null },
  admire: { animation: 'emote', tool: null },
};

function pose(action: AnimatorInput['action'], moving = false): PoseChoice {
  const out: PoseChoice = { animation: '', tool: null, direction: 's', frame: 0 };
  return choosePose({ nowMs: 5000, moving, facing: 'e', action, agent: 'none', hopStartMs: null, seed: 3 }, ANIMATIONS, out, CLIPS);
}

describe('which tool an action shows', () => {
  it('shows no tool while walking, or with no action', () => {
    expect(pose({ actionId: 'fish', animation: 'fish', startMs: 0 }, true)).toMatchObject({ animation: 'walk', tool: null });
    expect(pose(null)).toMatchObject({ animation: 'idle', tool: null });
  });

  it('chooses by the action, not by the simulation animation tag the action shares with another', () => {
    // Drawing water and tending animals both carry the tag "water", which is also the manifest's
    // name for watering a crop with a can. Neither uses a can.
    expect(pose({ actionId: 'draw_water', animation: 'water', startMs: 0 })).toMatchObject({ animation: 'watering', tool: null });
    expect(pose({ actionId: 'tend_animals', animation: 'water', startMs: 0 })).toMatchObject({ animation: 'watering', tool: null });
  });

  it('falls back to idle for an action the manifest does not name, never to another action\'s tool', () => {
    for (const [actionId, animation] of [['store', 'gather'], ['wander', 'look_around'], ['mystery', 'fish'], ['mystery2', 'chop']] as const) {
      expect(pose({ actionId, animation, startMs: 0 }), actionId).toMatchObject({ animation: 'idle', tool: null });
    }
  });
});

describe('the new leisure actions', () => {
  it('reads cross-legged with the book, and sits on a bench in the seat pose without it', () => {
    expect(pose({ actionId: 'read', animation: 'read', startMs: 0 })).toMatchObject({ animation: 'sit', tool: null, frame: 1, prop: 'book' });
    const bench = pose({ actionId: 'sit_bench', animation: 'sit', startMs: 0 });
    expect(bench).toMatchObject({ animation: 'sit', tool: null, frame: 2 });
    expect(bench.prop ?? null).toBeNull();
  });

  it('mines with the pickaxe and shows the manifest picture for the rest', () => {
    expect(pose({ actionId: 'gather_stone', animation: 'mine', startMs: 0 })).toMatchObject({ animation: 'tool_axe', tool: 'tool.pickaxe' });
    expect(pose({ actionId: 'watch_water', animation: 'idle', startMs: 0 })).toMatchObject({ animation: 'idle', tool: null });
    expect(pose({ actionId: 'browse_market', animation: 'emote', startMs: 0 })).toMatchObject({ animation: 'emote', tool: null });
    expect(pose({ actionId: 'admire', animation: 'emote', startMs: 0 })).toMatchObject({ animation: 'emote', tool: null });
  });

  it('shows the book only while reading', () => {
    expect(pose({ actionId: 'read', animation: 'read', startMs: 0 }, true).prop ?? null).toBeNull();
    expect(pose(null).prop ?? null).toBeNull();
  });
});
