import { beforeEach, describe, expect, it } from 'vitest';
import { World, type SimEvent } from '@agentverse/sim';
import { Director } from './director.js';
import type { DirectorEvent } from './events.js';
import type { DirectorModel, PlanRequest, PlanResult } from './model/director-model.js';
import type { DirectorPlan } from './plan.js';
import { ManualTime } from './time.js';

const T0 = Date.UTC(2026, 11, 5, 9);
const USAGE = { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** A model whose answers the test scripts; records every request. */
class FakeModel implements DirectorModel {
  readonly label = 'fake';
  readonly priceKey = 'claude-haiku-5-5';
  readonly requests: PlanRequest[] = [];
  answer: (r: PlanRequest) => Promise<PlanResult> = () => Promise.resolve(ok({ intents: [], placements: [], note: 'nothing to do', completed: [] }));

  plan(request: PlanRequest): Promise<PlanResult> {
    this.requests.push(request);
    return this.answer(request);
  }
}

function ok(plan: DirectorPlan): PlanResult {
  return { ok: true, plan, usage: USAGE, calls: 1 };
}

let time: ManualTime;
let world: World;
let model: FakeModel;
let director: Director;
let events: DirectorEvent[];

beforeEach(() => {
  time = new ManualTime(T0);
  world = World.generate({ seed: 3, villagerCount: 4 });
  model = new FakeModel();
  director = new Director({ world, model, clock: time, scheduler: time });
  events = [];
  director.on((e) => events.push(e));
});

/** Moves the fake clock in one-second steps, letting each started request finish. */
async function run(ms: number): Promise<void> {
  for (let t = 0; t < ms; t += 1000) {
    time.advance(Math.min(1000, ms - t));
    await director.settle();
  }
}

const ofType = <T extends DirectorEvent['type']>(type: T): Extract<DirectorEvent, { type: T }>[] => events.filter((e): e is Extract<DirectorEvent, { type: T }> => e.type === type);
const villagerIds = (): string[] => world.villagers().map((v) => v.id);

describe('play, pause and cadence', () => {
  it('starts paused and makes no call until play', async () => {
    await run(5 * 60_000);
    expect(model.requests).toHaveLength(0);
    expect(director.status().state).toBe('paused');
    director.play();
    await run(0);
    await run(1000);
    expect(model.requests).toHaveLength(1);
    expect(ofType('planRequested')[0]?.trigger).toBe('play');
  });

  it('looks again every cadence but skips the call when nothing relevant changed', async () => {
    director.play();
    await run(1000);
    expect(model.requests).toHaveLength(1);
    await run(60_000);
    expect(model.requests).toHaveLength(1);
    expect(ofType('skipped').map((e) => e.reason)).toContain('nothing_changed');
    // A change waits for the next regular look, a cadence after the last (skipped) one.
    world.addVillager('newcomer', 'Newcomer');
    await run(58_000);
    expect(model.requests).toHaveLength(1);
    await run(2_000);
    expect(model.requests).toHaveLength(2);
    expect(ofType('planRequested')[1]?.trigger).toBe('cadence');
  });

  it('honours a changed cadence, clamped into its bounds', async () => {
    expect(director.updateSettings({ cadenceMs: 1 }).cadenceMs).toBe(10_000);
    expect(director.updateSettings({ cadenceMs: 10 * 3_600_000 }).cadenceMs).toBe(3_600_000);
    director.updateSettings({ cadenceMs: 20_000 });
    director.play();
    await run(1000);
    world.addVillager('a', 'A');
    await run(21_000);
    expect(model.requests).toHaveLength(2);
  });

  it('stops calling when paused and when the village is hidden, and resumes after', async () => {
    director.play();
    await run(1000);
    director.pause();
    world.addVillager('a', 'A');
    director.instruct('plant saplings');
    await run(10 * 60_000);
    expect(model.requests).toHaveLength(1);
    expect(ofType('skipped').at(-1)?.reason).toBe('paused');

    director.play();
    await run(1000);
    expect(model.requests).toHaveLength(2);

    director.setVisible(false);
    expect(director.status()).toMatchObject({ state: 'hidden', nextCheckAt: null });
    director.instruct('chop trees');
    await run(10 * 60_000);
    expect(model.requests).toHaveLength(2);
    expect(time.pending).toBe(0);

    director.setVisible(true);
    await run(1000);
    expect(model.requests).toHaveLength(3);
    expect(ofType('planRequested').at(-1)?.trigger).toBe('visible');
  });

  it('makes no model call while Never (off), keeps instructions, and resumes in the remembered play state', async () => {
    director.play();
    await run(1000);
    expect(model.requests).toHaveLength(1);

    director.updateSettings({ cadenceMs: null });
    expect(director.status()).toMatchObject({ state: 'off', playing: true, nextCheckAt: null });
    expect(director.settings().cadenceMs).toBeNull();
    director.instruct('dam the stream');
    world.addVillager('extra', 'Extra');
    await run(10 * 60_000);
    expect(model.requests).toHaveLength(1);
    expect(director.instructions()).toHaveLength(1);
    expect(time.pending).toBe(0);

    director.updateSettings({ cadenceMs: 30_000 });
    expect(director.status().state).not.toBe('off');
    expect(director.status().playing).toBe(true);
    await run(1000);
    expect(model.requests).toHaveLength(2);

    director.updateSettings({ cadenceMs: null });
    director.pause();
    expect(director.status()).toMatchObject({ state: 'off', playing: false });
    director.updateSettings({ cadenceMs: 60_000 });
    await run(60_000);
    expect(model.requests).toHaveLength(2);
  });

  it('restores a Never cadence and the remembered playing flag without calling the model', async () => {
    director.updateSettings({ cadenceMs: null });
    director.play();
    director.instruct('plant saplings');
    const snap = JSON.parse(JSON.stringify(director.snapshot())) as unknown;
    expect((snap as { settings: { cadenceMs: unknown } }).settings.cadenceMs).toBeNull();

    const other = new Director({ world, model, clock: time, scheduler: time });
    expect(other.restore(snap)).toBe(true);
    expect(other.settings().cadenceMs).toBeNull();
    expect(other.status()).toMatchObject({ state: 'off', playing: true });
    await run(10 * 60_000);
    expect(model.requests).toHaveLength(0);
  });
});

describe('instructions', () => {
  it('plans promptly on a new instruction instead of waiting for the cadence', async () => {
    director.play();
    await run(1000);
    await run(5000);
    director.instruct('chop trees in forest_2');
    await run(1000);
    expect(model.requests).toHaveLength(2);
    expect(ofType('planRequested')[1]?.trigger).toBe('instruction');
    expect(model.requests[1]?.context).toContain('i1: "chop trees in forest_2" | nothing yet');
  });

  it('queues a new instruction during a request and runs one more call after it, with both', async () => {
    let release: (r: PlanResult) => void = () => undefined;
    model.answer = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    director.play();
    time.advance(0);
    expect(director.status().state).toBe('planning');
    director.instruct('plant saplings');
    director.instruct('everyone fish at the lake');
    expect(model.requests).toHaveLength(1);
    model.answer = () => Promise.resolve(ok({ intents: [], placements: [], note: '', completed: [] }));
    release(ok({ intents: [], placements: [], note: '', completed: [] }));
    await director.settle();
    expect(model.requests).toHaveLength(2);
    expect(ofType('planRequested')[1]?.trigger).toBe('queued');
    expect(model.requests[1]?.situation.instructions.map((i) => i.text)).toEqual(['plant saplings', 'everyone fish at the lake']);
  });

  it('keeps instructions until the model reports them complete or the user removes them', async () => {
    director.play();
    const a = director.instruct('dam the stream');
    const b = director.instruct('plant saplings');
    director.instruct('chop trees');
    expect(director.instruct('   ')).toBeNull();
    expect(ofType('error').at(-1)).toMatchObject({ kind: 'input' });
    expect(director.instructions().map((i) => i.id)).toEqual(['i1', 'i2', 'i3']);

    model.answer = () => Promise.resolve(ok({ intents: [], placements: [], note: 'saplings done', completed: [b?.id ?? '', 'i99'] }));
    await run(1000);
    expect(director.instructions().map((i) => i.id)).toEqual(['i1', 'i3']);
    expect(ofType('instructionCompleted').map((e) => e.instruction.id)).toEqual(['i2']);
    expect(ofType('planApplied').at(-1)).toMatchObject({ note: 'saplings done', completed: ['i2'] });

    expect(director.removeInstruction(a?.id ?? '')).toBe(true);
    expect(director.removeInstruction('nope')).toBe(false);
    director.clearInstructions();
    expect(director.instructions()).toEqual([]);
    expect(ofType('instructionRemoved').map((e) => e.id)).toEqual(['i1', 'i3']);
  });

  it('includes the theme in every request', async () => {
    director.setTheme('  a quiet medieval village  ');
    director.play();
    await run(1000);
    expect(model.requests[0]?.context).toContain('Theme from the user (steer choices by it): a quiet medieval village');
    expect(director.getTheme()).toBe('a quiet medieval village');
  });
});

describe('skip rules and limits', () => {
  it('skips when every villager is busy with the user\'s work', async () => {
    for (const id of villagerIds()) world.setVillagerBusy(id, true, 'a real task');
    director.instruct('chop trees');
    director.play();
    await run(1000);
    expect(model.requests).toHaveLength(0);
    expect(ofType('skipped').at(-1)?.reason).toBe('no_free_villagers');
  });

  it('stops at the hourly call limit, says so once, and resumes when the window frees', async () => {
    director.updateSettings({ maxCallsPerHour: 2, cadenceMs: 60_000 });
    director.play();
    for (let i = 0; i < 5; i++) {
      world.addVillager(`v${i}`, `V${i}`);
      await run(60_000);
    }
    expect(model.requests).toHaveLength(2);
    expect(ofType('limitReached')).toHaveLength(1);
    // Calls are metered when they return; the window frees an hour after the first one.
    expect(ofType('limitReached')[0]).toMatchObject({ limit: 'calls_per_hour', resumesAt: (ofType('usage')[0]?.at ?? 0) + 3_600_000 });
    expect(ofType('limitReached')[0]?.message).toContain('scripted life');
    expect(director.status()).toMatchObject({ state: 'limited', limit: 'calls_per_hour' });
    await run(60 * 60_000);
    expect(model.requests.length).toBeGreaterThan(2);
    expect(director.status().limit).toBeNull();
  });

  it('stops at the daily token budget until the next UTC day', async () => {
    director.updateSettings({ dailyTokenBudget: 1_000 });
    director.play();
    await run(1000);
    world.addVillager('a', 'A');
    await run(60_000);
    expect(model.requests).toHaveLength(1);
    expect(ofType('limitReached')[0]).toMatchObject({ limit: 'daily_tokens', resumesAt: Date.UTC(2026, 11, 6) });
  });

  it('keeps a running usage meter with cost', async () => {
    director.play();
    await run(1000);
    const meter = ofType('usage').at(-1)?.meter;
    expect(meter).toMatchObject({ calls: 1, usage: USAGE });
    expect(meter?.estimatedCostUsd).toBeCloseTo((1000 * 0.1 + 100 * 0.5) / 1e6, 9);
    expect(director.usage()).toEqual(meter);
  });
});

describe('errors never reach the host', () => {
  it('turns a rejecting model, a missing key and a throwing listener into events', async () => {
    director.on(() => {
      throw new Error('broken UI');
    });
    model.answer = () => Promise.reject(new Error('socket closed'));
    director.play();
    await run(1000);
    expect(ofType('error').at(-1)).toMatchObject({ kind: 'unknown', message: 'socket closed' });

    model.answer = () => Promise.resolve({ ok: false, kind: 'no_key', message: 'No Claude API key is set.', usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, calls: 0 });
    await run(60_000);
    expect(ofType('error').at(-1)).toMatchObject({ kind: 'no_key' });
  });

  it('retries a transient failure at the next cadence but waits for a change after a lasting one', async () => {
    model.answer = () => Promise.resolve({ ok: false, kind: 'network', message: 'offline', usage: USAGE, calls: 1 });
    director.play();
    await run(1000);
    await run(60_000);
    expect(model.requests).toHaveLength(2);

    model.answer = () => Promise.resolve({ ok: false, kind: 'auth', message: 'bad key', usage: USAGE, calls: 1 });
    await run(60_000);
    expect(model.requests).toHaveLength(3);
    await run(5 * 60_000);
    expect(model.requests).toHaveLength(3);
    director.instruct('plant saplings');
    await run(1000);
    expect(model.requests).toHaveLength(4);
  });
});

describe('feedback from the world', () => {
  it('reports refusals with the sim\'s reason in the next prompt and never resends the same refused intent', async () => {
    const [busy, free] = villagerIds();
    world.setVillagerBusy(busy ?? '', true, 'fixing a bug');
    const refusedIntent = { villager: busy ?? '', action: 'fish' };
    model.answer = () => Promise.resolve(ok({ intents: [refusedIntent, { villager: free ?? '', action: 'celebrate' }], placements: [], note: '', completed: [] }));
    const rejected: string[] = [];
    world.on((e) => {
      if (e.type === 'intentRejected') rejected.push(e.code);
    });
    director.instruct('everyone fish');
    director.play();
    await run(1000);
    const first = ofType('planApplied')[0]?.outcomes;
    expect(first?.map((o) => o.status)).toEqual(['rejected', 'accepted']);
    expect(first?.[0]).toMatchObject({ code: 'villager_busy' });
    expect(rejected).toEqual(['villager_busy']);

    // The celebration finishing is progress on a standing instruction: a follow-up plan comes soon.
    for (let i = 0; i < 30; i++) {
      world.step(1000);
      await run(1000);
    }
    expect(model.requests.length).toBeGreaterThanOrEqual(2);
    const context = model.requests[1]?.context ?? '';
    expect(context).toContain(`${busy} fish: REFUSED villager_busy`);
    expect(context).toMatch(/Since then: .*celebrated/);
    const second = ofType('planApplied')[1]?.outcomes;
    expect(second?.[0]).toMatchObject({ status: 'repeat' });
    expect(rejected).toEqual(['villager_busy']);
  });
});

describe('snapshot and restore', () => {
  it('round-trips instructions, theme, settings, play state and the meter as plain JSON', async () => {
    director.setTheme('a city');
    director.updateSettings({ cadenceMs: 120_000, maxCallsPerHour: 30 });
    director.instruct('dam the stream');
    director.play();
    await run(1000);
    const json = JSON.parse(JSON.stringify(director.snapshot())) as unknown;

    const other = new Director({ world, model: new FakeModel(), clock: time, scheduler: time });
    expect(other.restore(json)).toBe(true);
    expect(other.snapshot()).toEqual(director.snapshot());
    expect(other.status().playing).toBe(true);
    expect(other.instruct('plant saplings')?.id).toBe('i2');

    const errors: DirectorEvent[] = [];
    other.on((e) => errors.push(e));
    expect(other.restore({ format: 'something-else' })).toBe(false);
    expect(errors.at(-1)).toMatchObject({ type: 'error', kind: 'restore' });
    expect(other.getTheme()).toBe('a city');
    other.dispose();
  });
});

function requested() {
  return ofType('planRequested').map(({ trigger, at }) => [trigger, at - T0]);
}

async function startWork(tasks: number, building = false, standing = true, cadenceMs = 3_600_000) {
  director.updateSettings({ cadenceMs, followUpGapMs: 10_000 });
  model.answer = () => Promise.resolve(ok({
    intents: villagerIds().slice(0, tasks).map((villager) => ({ villager, action: 'celebrate' })),
    placements: building ? [{ place: 'hut', near: villagerIds()[0] ?? '' }] : [],
    note: '', completed: [],
  }));
  director.play();
  if (standing) director.instruct('Make a square');
  time.advance(0);
  await director.settle();
  expect(director.status()).toMatchObject({ runningTasks: tasks, buildingPlacements: building ? 1 : 0 });
  model.answer = () => Promise.resolve(ok({ intents: [], placements: [], note: '', completed: ['i1', 'i2'] }));
}

function finishTasks() {
  for (let index = 0; index < 30 && director.status().runningTasks > 0; index++) world.step(1000);
  expect(director.status().runningTasks).toBe(0);
}

describe('plan recall', () => {
  it('recalls once after the last of three tasks', async () => {
    await startWork(3);
    for (const [index, id] of villagerIds().slice(0, 2).entries()) {
      expect(world.cancelTask(id, 'user').ok).toBe(true);
      expect(director.status().runningTasks).toBe(2 - index);
      await run(20_000);
      expect(requested()).toEqual([['instruction', 0]]);
    }
    finishTasks();
    await run(20_000);
    expect(requested()).toEqual([['instruction', 0], ['plan_done', 40_000]]);
    expect(ofType('instructionCompleted')).toHaveLength(1);
  });

  it.each([true, false])('waits for both tasks and construction (building finishes first: %s)', async (buildingFirst) => {
    await startWork(2, true);
    const finishBuilding = () => expect(world.completeConstructionNow()).toBe(1);
    if (buildingFirst) finishBuilding();
    else finishTasks();
    await run(5000);
    expect(requested()).toEqual([['instruction', 0]]);
    if (buildingFirst) finishTasks();
    else finishBuilding();
    await run(4999);
    expect(requested()).toEqual([['instruction', 0]]);
    await run(1);
    expect(requested()).toEqual([['instruction', 0], ['plan_done', 10_000]]);
    expect(model.requests[1]?.context).toMatch(/Since then: /);
    expect(ofType('instructionCompleted')[0]?.instruction.progress).toMatchObject({ celebrate: 2, 'built:hut': 1 });
  });

  it('recalls after two minutes without progress and backs off after a stall call', async () => {
    await startWork(1, true);
    model.answer = () => Promise.resolve(ok({ intents: [], placements: [], note: '', completed: [] }));
    await run(30_000);
    finishTasks();
    await run(119_999);
    expect(requested()).toEqual([['instruction', 0]]);
    await run(1);
    expect(requested()).toEqual([['instruction', 0], ['plan_stalled', 150_000]]);
    expect(model.requests[1]?.context).toMatch(/Being built .*hut/s);
    await run(239_999);
    expect(model.requests).toHaveLength(2);
    await run(1);
    expect(requested()).toEqual([['instruction', 0], ['plan_stalled', 150_000], ['plan_stalled', 390_000]]);
  });

  it('recalls a plan that never progresses at two, six and fourteen minutes', async () => {
    await startWork(0, true);
    model.answer = () => Promise.resolve(ok({ intents: [], placements: [], note: '', completed: [] }));
    for (const [index, wait] of [120_000, 240_000, 480_000].entries()) {
      await run(wait - 1);
      expect(model.requests).toHaveLength(index + 1);
      await run(1);
    }
    expect(requested()).toEqual([
      ['instruction', 0],
      ['plan_stalled', 120_000],
      ['plan_stalled', 360_000],
      ['plan_stalled', 840_000],
    ]);
  });

  it('keeps waiting when pieces of the same placement finish', async () => {
    const emit = interceptWorld();
    const from = villagerIds()[0] ?? '';
    const to = world.landmarks().find((landmark) => landmark.kind === 'stream')?.id ?? '';
    model.answer = () => Promise.resolve(ok({ intents: [], placements: [{ place: 'road', from, to }], note: '', completed: [] }));
    director.updateSettings({ cadenceMs: 3_600_000 });
    director.play();
    director.instruct('Build a road');
    await run(1000);
    expect(director.status().buildingPlacements).toBe(1);
    expect(world.sites().length).toBeGreaterThan(2);
    for (let piece = 0; piece < 2; piece++) {
      await run(100_000);
      const feature = world.sites()[0];
      if (!feature?.site) throw new Error('Expected an open road piece');
      const site = feature.site;
      emit.mute = true;
      expect(world.cancelPlacement(feature.id, 'director').ok).toBe(true);
      emit.mute = false;
      emit.send({ type: 'siteCompleted', timeMs: 0, featureId: feature.id, placementId: site.placementId, placeable: site.placeable, partOf: site.partOf, placementDone: false, at: feature, placedBy: 'director' });
      expect(requested()).toEqual([['instruction', 0]]);
      expect(director.status().buildingPlacements).toBe(1);
    }
    await run(119_999);
    expect(model.requests).toHaveLength(1);
    await run(1);
    expect(requested()[1]).toEqual(['plan_stalled', 321_000]);
  });

  it('skips regular looks a full pace apart until the plan exceeds 15 minutes', async () => {
    await startWork(1, false, false, 300_000);
    await run(900_000);
    expect(requested()).toEqual([['play', 0]]);
    expect(ofType('skipped').map(({ at, reason }) => [at - T0, reason])).toEqual(
      [300_000, 600_000, 900_000].map((at) => [at, 'plan_in_progress']),
    );
    expect(director.status().nextCheckAt).toBe(T0 + 1_200_000);
    await run(300_000);
    expect(requested()).toEqual([['play', 0], ['cadence', 1_200_000]]);
  });

  it('handles a new instruction mid-plan without changing the pace deadline', async () => {
    await startWork(1, true, true, 60_000);
    await run(5000);
    director.instruct('Change the square');
    await run(1000);
    expect(requested()).toEqual([['instruction', 0], ['instruction', 5000]]);
    expect(director.status()).toMatchObject({ runningTasks: 1, buildingPlacements: 1, nextCheckAt: T0 + 60_000 });
  });

  it('leaves finished and stalled work to the timer when no instruction stands', async () => {
    await startWork(1, true, false);
    finishTasks();
    await run(125_000);
    expect(world.completeConstructionNow()).toBe(1);
    await run(125_000);
    expect(requested()).toEqual([['play', 0]]);
    expect(director.status().nextCheckAt).toBe(T0 + 3_600_000);
  });
});

describe('retry recall', () => {
  it('tries a fruitless plan again after 30 seconds and two minutes, then waits for a change', async () => {
    await startWork(0);
    model.answer = () => Promise.resolve(ok({ intents: [], placements: [], note: '', completed: [] }));
    await run(29_999);
    expect(model.requests).toHaveLength(1);
    await run(1);
    await run(119_999);
    expect(model.requests).toHaveLength(2);
    await run(1);
    await run(180_000);
    expect(requested()).toEqual([['instruction', 0], ['retry', 30_000], ['retry', 150_000]]);
    expect(director.status().nextCheckAt).toBe(T0 + 3_600_000);
    await run(3_600_000 - 330_000);
    expect(ofType('skipped').at(-1)?.reason).toBe('nothing_changed');
    expect(model.requests).toHaveLength(3);
  });

  it('retries a transient failure and stops at a sticky one', async () => {
    director.updateSettings({ cadenceMs: 3_600_000 });
    model.answer = () => Promise.resolve({ ok: false, kind: 'network', message: 'offline', usage: USAGE, calls: 1 });
    director.play();
    director.instruct('Make a square');
    time.advance(0);
    await director.settle();
    await run(29_999);
    expect(model.requests).toHaveLength(1);
    model.answer = () => Promise.resolve({ ok: false, kind: 'auth', message: 'bad key', usage: USAGE, calls: 1 });
    await run(1);
    await run(150_000);
    expect(requested()).toEqual([['instruction', 0], ['retry', 30_000]]);
    expect(ofType('error').map((e) => e.kind)).toEqual(['network', 'auth']);
  });

  it('stops retrying before spending another call on a remembered refusal', async () => {
    model.answer = () => Promise.resolve(ok({ intents: [{ villager: 'missing', action: 'celebrate' }], placements: [], note: '', completed: [] }));
    director.play();
    director.instruct('Celebrate');
    time.advance(0);
    await director.settle();
    await run(200_000);
    expect(requested()).toEqual([['instruction', 0], ['retry', 30_000]]);
    expect(ofType('planApplied').map((event) => event.outcomes[0]?.status)).toEqual(['rejected', 'repeat']);
  });

  it('lets world changes reset the retry count after exhausting it', async () => {
    await startWork(0, false, true, 60_000);
    model.answer = () => Promise.resolve(ok({ intents: [], placements: [], note: '', completed: [] }));
    await run(151_000);
    expect(requested()).toEqual([['instruction', 0], ['retry', 30_000], ['retry', 150_000]]);
    world.addVillager('newcomer', 'Newcomer');
    await run(30_000);
    expect(requested().at(-1)).toEqual(['cadence', 180_000]);
    const retryDue = director.status().nextCheckAt ?? 0;
    expect(retryDue).toBe(T0 + 210_000);
    await run(retryDue - time.now());
    expect(requested().at(-1)).toEqual(['retry', 210_000]);
  });

  it('checks the hourly limit and free villagers before following a retry deadline', async () => {
    director.updateSettings({ maxCallsPerHour: 1 });
    await startWork(0);
    await run(30_000);
    expect(model.requests).toHaveLength(1);
    expect(ofType('limitReached')[0]?.limit).toBe('calls_per_hour');
    expect(director.status().nextCheckAt).toBe(T0 + 3_600_000);
    for (const id of villagerIds()) world.setVillagerBusy(id, true, 'Owner work');
    await run(3_600_000 - 30_000);
    expect(model.requests).toHaveLength(1);
    expect(ofType('skipped').at(-1)?.reason).toBe('no_free_villagers');
  });

  const disable = {
    off: () => director.updateSettings({ cadenceMs: null }),
    paused: () => director.pause(),
    hidden: () => director.setVisible(false),
  };
  it.each(Object.keys(disable) as (keyof typeof disable)[])('%s blocks both plan completion and retry calls', async (state) => {
    await startWork(1);
    finishTasks();
    expect(director.status().nextCheckAt).toBe(T0 + 10_000);
    disable[state]();
    await run(150_000);
    expect(requested()).toEqual([['instruction', 0]]);
    expect(time.pending).toBe(0);

    director.dispose();
    director = new Director({ world, model, clock: time, scheduler: time });
    model.answer = () => Promise.resolve(ok({ intents: [], placements: [], note: '', completed: [] }));
    director.play();
    director.instruct('Make another square');
    time.advance(0);
    await director.settle();
    expect(director.status().nextCheckAt).toBe(T0 + 180_000);
    disable[state]();
    await run(150_000);
    expect(model.requests).toHaveLength(2);
    expect(time.pending).toBe(0);
  });
});

function interceptWorld() {
  director.dispose();
  let handler: (event: SimEvent) => void = () => {};
  const control = { mute: false, send: (event: SimEvent) => handler(event) };
  const filtered = new Proxy(world, {
    get(target, key) {
      if (key === 'on') return (listener: typeof handler) => {
        handler = listener;
        return target.on((event) => { if (!control.mute) listener(event); });
      };
      const value: unknown = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  director = new Director({ world: filtered, model, clock: time, scheduler: time });
  director.on((event) => events.push(event));
  return control;
}

describe('tracking live work', () => {
  const endTask = {
    cancelled: (id: string) => world.cancelTask(id, 'user').ok,
    removed: (id: string) => world.removeVillager(id),
    busy: (id: string) => { world.setVillagerBusy(id, true, 'Owner work'); return true; },
    reassigned: (id: string) => world.submitIntent({ villagerId: id, actionId: 'rest', source: 'user' }).accepted,
  };
  it.each(Object.keys(endTask) as (keyof typeof endTask)[])('clears a task when the villager is %s', async (path) => {
    await startWork(1);
    expect(endTask[path](villagerIds()[0] ?? '')).toBe(true);
    expect(director.status().runningTasks).toBe(0);
    await run(10_000);
    expect(requested()).toEqual([['instruction', 0], ['plan_done', 10_000]]);
  });

  const endSite = {
    cancelled: (site: NonNullable<ReturnType<World['sites']>[number]>) => world.cancelPlacement(site.id, 'director').ok,
    erased: (site: NonNullable<ReturnType<World['sites']>[number]>) => world.applyUserEdit({ type: 'removeFeature', x: site.x, y: site.y }).ok,
  };
  it.each(Object.keys(endSite) as (keyof typeof endSite)[])('clears a placement when its last site is %s', async (path) => {
    await startWork(0, true);
    const site = world.sites()[0];
    if (!site) throw new Error('Expected a hut site');
    expect(endSite[path](site)).toBe(true);
    expect(director.status().buildingPlacements).toBe(0);
    await run(10_000);
    expect(requested()).toEqual([['instruction', 0], ['plan_done', 10_000]]);
  });

  it('reconciles both tasks and placements when their end events are missed', async () => {
    const emit = interceptWorld();
    await startWork(1, true, true, 60_000);
    emit.mute = true;
    expect(world.removeVillager(villagerIds()[0] ?? '')).toBe(true);
    expect(world.completeConstructionNow()).toBe(1);
    expect(director.status()).toMatchObject({ runningTasks: 1, buildingPlacements: 1 });
    await run(60_000);
    expect(director.status()).toMatchObject({ runningTasks: 0, buildingPlacements: 0 });
    expect(requested()).toEqual([['instruction', 0], ['plan_done', 60_000]]);
  });

  it('recovers saved work from the restored world and drops it on replacement', async () => {
    await startWork(1, true);
    const snapshot = director.snapshot();
    const restored = World.restore(world.snapshot());
    director.dispose();
    director = new Director({ world: restored, model, clock: time, scheduler: time });
    director.on((event) => events.push(event));
    expect(director.restore(snapshot)).toBe(true);
    expect(director.status()).toMatchObject({ runningTasks: 1, buildingPlacements: 1 });
    await run(1000);
    expect(model.requests).toHaveLength(1);
    expect(restored.cancelTask(villagerIds()[0] ?? '', 'user').ok).toBe(true);
    expect(restored.completeConstructionNow()).toBe(1);
    await run(1000);
    expect(requested()).toEqual([['instruction', 0], ['plan_done', 1000]]);
    director.dispose();

    director = new Director({ world: World.generate({ seed: 99, villagerCount: 4 }), model, clock: time, scheduler: time });
    expect(director.restore(snapshot)).toBe(true);
    expect(director.status()).toMatchObject({ runningTasks: 0, buildingPlacements: 0 });
    await run(1000);
    expect(model.requests).toHaveLength(3);
  });
});
