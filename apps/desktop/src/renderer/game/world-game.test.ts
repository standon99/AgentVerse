import { describe, expect, it } from 'vitest';
import type { WorldView } from '@agent-village/protocol';
import type { GameAnimation } from '../art/manifest.js';
import { ATTENTION_TUNING, freshAttention, updateAttention } from './attention.js';
import { SimTimeEstimator } from './sim-clock.js';
import { choosePose, directionOf, type AnimatorInput, type PoseChoice } from './villager-animator.js';
import { VillagerMotion } from './villager-motion.js';
import { groundWorldActions, villagerWorldActions } from './world-actions.js';
import { WorldState } from './world-state.js';

describe('SimTimeEstimator', () => {
  it('runs on the local clock between updates and never goes back for small corrections', () => {
    const clock = new SimTimeEstimator();
    clock.sync(5000, 100);
    expect(clock.now(300)).toBe(5200);
    clock.sync(5150, 300); // the core is 50 ms behind the estimate
    expect(clock.now(300)).toBe(5200);
    expect(clock.now(400)).toBeGreaterThan(5200);
  });

  it('jumps when the core moved on a lot (after sleep)', () => {
    const clock = new SimTimeEstimator();
    clock.sync(1000, 0);
    clock.sync(60_000, 10);
    expect(clock.now(10)).toBe(60_000);
  });
});

describe('VillagerMotion', () => {
  const plan = { startMs: 0, from: { x: 0, y: 0 }, steps: [{ x: 1, y: 0, atMs: 400 }, { x: 1, y: 1, atMs: 800 }] };

  it('interpolates along a plan and faces the way it walks', () => {
    const motion = new VillagerMotion(0, 0, 's', plan);
    expect(motion.sample(200)).toMatchObject({ x: 0.5, y: 0, facing: 'e', moving: true });
    expect(motion.sample(600)).toMatchObject({ x: 1, y: 0.5, facing: 's', moving: true });
    expect(motion.sample(1000)).toMatchObject({ x: 1, y: 1, moving: false });
  });

  it('lets a planned stop finish and eases an early stop back onto its tile', () => {
    const motion = new VillagerMotion(0, 0, 's', plan);
    motion.stop({ x: 1, y: 1 }, 800, 700);
    expect(motion.sample(750).moving).toBe(true);
    const cut = new VillagerMotion(0, 0, 's', plan);
    cut.stop({ x: 1, y: 0 }, 400, 600);
    const at = cut.sample(600);
    expect(at.y).toBeCloseTo(0.5);
    expect(cut.sample(2000)).toMatchObject({ x: 1, y: 0 });
  });

  it('starts a new plan from where the villager is drawn, not from its last tile', () => {
    const motion = new VillagerMotion(0, 0, 's', plan);
    motion.setPlan({ startMs: 400, from: { x: 1, y: 0 }, steps: [{ x: 2, y: 0, atMs: 850 }] }, 200);
    // No jump at the moment the plan is replaced, and it joins the new plan's own timeline.
    expect(motion.sample(200).x).toBeCloseTo(0.5);
    expect(motion.sample(850).x).toBeCloseTo(2);
    expect(motion.sample(2000).x).toBeCloseTo(2);
  });
});

const ANIMATIONS: Record<string, GameAnimation> = {
  idle: { frameSize: 64, frameMs: 400, loop: true, frames: [{ base: 'idle', col: 0 }, { base: 'idle', col: 0 }, { base: 'idle', col: 1 }] },
  walk: { frameSize: 64, frameMs: 100, loop: true, frames: Array.from({ length: 8 }, (_, i) => ({ base: 'walk', col: i + 1 })) },
  sit: { frameSize: 64, frameMs: 1000, loop: false, poses: true, frames: [0, 1, 2].map((col) => ({ base: 'sit', col })) },
  hop: { frameSize: 64, frameMs: 90, loop: false, frames: [0, 1, 2, 3, 4, 1].map((col) => ({ base: 'jump', col })) },
  emote: { frameSize: 64, frameMs: 500, loop: false, poses: true, frames: [0, 1, 2].map((col) => ({ base: 'emote', col })) },
  tool_axe: { frameSize: 128, frameMs: 90, loop: true, tool: 'tool_axe', frames: [5, 5, 4, 4, 3, 1, 0, 0, 0, 0].map((col) => ({ base: 'slash', col, toolCol: col })) },
  tool_hammer: { frameSize: 128, frameMs: 90, loop: true, tool: 'tool_hammer', frames: [5, 4, 1, 0].map((col) => ({ base: 'slash', col, toolCol: col })) },
  tool_rod: { frameSize: 128, frameMs: 120, loop: false, tool: 'tool_rod', frames: [0, 1, 2].map((col, i) => ({ base: 'thrust', col, toolCol: i })) },
  watering: { frameSize: 64, frameMs: 150, loop: false, frames: [0, 1, 4].map((col) => ({ base: 'thrust', col })) },
};

function pose(input: Partial<AnimatorInput>): PoseChoice {
  const full: AnimatorInput = { nowMs: 1000, moving: false, facing: 's', action: null, agent: 'none', hopStartMs: null, seed: 4, ...input };
  return choosePose(full, ANIMATIONS, { animation: '', tool: null, direction: 's', frame: 0 });
}

describe('choosePose', () => {
  it('maps the simulation tags onto the manifest animations and tools', () => {
    expect(pose({ action: { actionId: 'chop_tree', animation: 'chop', startMs: 0 } })).toMatchObject({ animation: 'tool_axe', tool: 'tool.axe' });
    expect(pose({ action: { actionId: 'gather_stone', animation: 'mine', startMs: 0 } })).toMatchObject({ animation: 'tool_axe', tool: 'tool.pickaxe' });
    expect(pose({ action: { actionId: 'fish', animation: 'fish', startMs: 0 } })).toMatchObject({ animation: 'tool_rod', tool: 'tool.fishing_rod' });
    expect(pose({ action: { actionId: 'build_dam', animation: 'build', startMs: 0 } })).toMatchObject({ animation: 'tool_hammer', tool: 'tool.hammer' });
    expect(pose({ action: { actionId: 'plant_sapling', animation: 'dig', startMs: 0 } })).toMatchObject({ animation: 'watering', tool: 'tool.watering_can' });
    expect(pose({ action: { actionId: 'clear_stump', animation: 'dig', startMs: 0 } })).toMatchObject({ animation: 'tool_axe', tool: 'tool.axe' });
    expect(pose({ action: { actionId: 'rest', animation: 'sit', startMs: 0 } })).toMatchObject({ animation: 'sit', tool: null, frame: 1 });
    expect(pose({ action: { actionId: 'celebrate', animation: 'cheer', startMs: 0 } }).animation).toBe('hop');
    expect(pose({ action: { actionId: 'new', animation: 'unknown', startMs: 0 } }).animation).toBe('idle');
  });

  it('walks while moving, whatever else is going on', () => {
    expect(pose({ moving: true, agent: 'asleep', facing: 'nw' })).toMatchObject({ animation: 'walk', direction: 'w' });
  });

  it('puts agent work before village life, and hops once for attention', () => {
    expect(pose({ agent: 'tool-work', action: { actionId: 'fish', animation: 'fish', startMs: 0 } }).animation).toBe('tool_hammer');
    expect(pose({ agent: 'thinking' }).animation).toBe('sit');
    expect(pose({ agent: 'attention', hopStartMs: 900 }).animation).toBe('hop');
    expect(pose({ agent: 'attention', hopStartMs: 0 }).animation).toBe('idle');
  });

  it('turns eight directions into the four sheet rows', () => {
    expect(['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'].map((f) => directionOf(f as never))).toEqual(['n', 'e', 'e', 'e', 's', 'w', 'w', 'w']);
  });
});

describe('updateAttention', () => {
  const base = { mapWidth: 40, mapHeight: 30, simNow: 0 };

  it('sends the villager beside the cursor, follows only after the cursor strays and the throttle passes', () => {
    const state = freshAttention();
    expect(updateAttention(state, { ...base, villager: { x: 2, y: 2 }, moving: false, cursor: { x: 10, y: 5 }, now: 0 })).toEqual({ x: 9, y: 5 });
    expect(updateAttention(state, { ...base, villager: { x: 5, y: 3 }, moving: true, cursor: { x: 11, y: 5 }, now: 100 })).toBeUndefined();
    expect(updateAttention(state, { ...base, villager: { x: 5, y: 3 }, moving: true, cursor: { x: 20, y: 5 }, now: 200 })).toBeUndefined();
    expect(updateAttention(state, { ...base, villager: { x: 5, y: 3 }, moving: true, cursor: { x: 20, y: 5 }, now: ATTENTION_TUNING.throttleMs })).toEqual({ x: 19, y: 5 });
  });

  it('hops once on arrival', () => {
    const state = freshAttention();
    updateAttention(state, { ...base, villager: { x: 2, y: 2 }, moving: false, cursor: { x: 4, y: 2 }, now: 0 });
    updateAttention(state, { ...base, villager: { x: 3, y: 2 }, moving: false, cursor: { x: 4, y: 2 }, now: 10, simNow: 77 });
    expect(state).toMatchObject({ hopped: true, hopStartMs: 77 });
    updateAttention(state, { ...base, villager: { x: 3, y: 2 }, moving: false, cursor: { x: 4, y: 2 }, now: 20, simNow: 99 });
    expect(state.hopStartMs).toBe(77);
  });
});

describe('world actions', () => {
  it('offers villager jobs from the catalogue', () => {
    expect(villagerWorldActions('mia').map((e) => e.request.actionId)).toContain('chop_tree');
  });

  it('offers the right jobs for a tree, water and open ground', () => {
    const tree = groundWorldActions({ x: 3, y: 4, water: 0, feature: { id: 'f1', kind: 'tree', x: 3, y: 4 }, kind: { id: 'tree', label: 'tree', tags: ['tree', 'choppable'], blocksMovement: true } });
    expect(tree.map((e) => e.label)).toEqual(['Chop this tree']);
    expect(tree[0]?.request.target).toEqual({ type: 'feature', featureId: 'f1' });
    const water = groundWorldActions({ x: 1, y: 1, water: 1, feature: undefined, kind: undefined });
    expect(water.map((e) => e.request.actionId)).toEqual(['build_dam', 'fish']);
    const open = groundWorldActions({ x: 1, y: 1, water: 0, feature: undefined, kind: undefined });
    expect(open.map((e) => e.request.actionId)).toEqual(['plant_sapling', 'go_to']);
  });
});

describe('WorldState', () => {
  const view: WorldView = {
    seed: '1',
    width: 4,
    height: 3,
    timeMs: 1000,
    dayPhase: 'day',
    weather: 'clear',
    weatherHeld: false,
    mode: 'creative',
    resources: { wood: 0, stone: 0 },
    ground: Array.from({ length: 12 }, () => 'grass'),
    water: Array.from({ length: 12 }, () => 0),
    features: [{ id: 'f1', kind: 'tree', x: 1, y: 1 }],
    animals: [],
    villagers: [{ id: 'mia', name: 'Mia', x: 0, y: 0, facing: 's', movement: null, action: null, task: null, busy: false, held: false }],
    featureKinds: [{ id: 'tree', label: 'tree', tags: ['choppable'], blocksMovement: true }],
    centre: { x: 2, y: 1 },
  };

  it('applies water, feature, movement and task changes and tells listeners', () => {
    let local = 0;
    const state = new WorldState(() => local);
    state.load(view);
    const tiles: number[] = [];
    const features: string[] = [];
    state.subscribe({ tiles: (t) => tiles.push(t.length), feature: (x, y, before, after) => features.push(`${x},${y}:${before?.kind}->${after?.kind}`) });
    state.apply({
      timeMs: 1100,
      changes: [
        { type: 'water', tiles: [{ x: 2, y: 2, depth: 1 }] },
        { type: 'feature', x: 1, y: 1, feature: { id: 'f1', kind: 'stump', x: 1, y: 1 } },
        { type: 'movement', villagerId: 'mia', plan: { startMs: 1100, from: { x: 0, y: 0 }, steps: [{ x: 1, y: 0, atMs: 1550 }] } },
        { type: 'task', villagerId: 'mia', task: { actionId: 'go_to', source: 'user' } },
      ],
    });
    expect(state.waterAt(2, 2)).toBe(1);
    expect(tiles).toEqual([1]);
    expect(features).toEqual(['1,1:tree->stump']);
    expect(state.villager('mia')?.task).toEqual({ actionId: 'go_to', source: 'user' });
    local = 225;
    const now = state.simNow();
    expect(state.villager('mia')?.motion.sample(now).x).toBeCloseTo((now - 1100) / 450);
  });
});
