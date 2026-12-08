import { describe, expect, it } from 'vitest';
import { World } from '@agentverse/sim';
import { Director } from './director.js';
import { freeVillagers, type DirectorWorld } from './director-world.js';
import type { DirectorEvent } from './events.js';
import type { DirectorModel, PlanRequest, PlanResult } from './model/director-model.js';
import { ScriptedDirectorModel } from './model/scripted-director-model.js';
import { ManualTime } from './time.js';

/** Wraps a model to keep every request it was sent. */
class Recording implements DirectorModel {
  readonly label: string;
  readonly priceKey: string;
  readonly requests: PlanRequest[] = [];
  private readonly inner: DirectorModel;

  constructor(inner: DirectorModel) {
    this.inner = inner;
    this.label = inner.label;
    this.priceKey = inner.priceKey;
  }

  plan(request: PlanRequest): Promise<PlanResult> {
    this.requests.push(request);
    return this.inner.plan(request);
  }
}

/** Steps world and director together on one clock, 100 ms at a time, until `done` or the limit. */
async function live(world: World, time: ManualTime, director: Director, maxMs: number, done: () => boolean): Promise<number> {
  for (let t = 0; t < maxMs; t += 100) {
    world.step(100);
    time.advance(100);
    await director.settle();
    if (done()) return t;
  }
  return maxMs;
}

describe('the sim World as a DirectorWorld', () => {
  it('satisfies the interface without an adapter', () => {
    const world: DirectorWorld = World.generate({ seed: 3, villagerCount: 2 });
    expect(world.describeActions().actions.length).toBeGreaterThan(5);
    expect(freeVillagers(world)).toHaveLength(2);
  });

  it('counts villagers on scripted life as free, and busy or user-tasked ones as not', () => {
    const world = World.generate({ seed: 3, villagerCount: 3 });
    const [a, b] = world.villagers();
    world.setVillagerBusy(a?.id ?? '', true, 'real work');
    world.submitIntent({ villagerId: b?.id ?? '', actionId: 'rest', source: 'user' });
    world.step(2000);
    expect(freeVillagers(world).map((v) => v.id)).toEqual([world.villagers()[2]?.id]);
  });
});

describe('a multi-step goal against a real world', () => {
  it('"dam the stream by forest_2": chops, gathers stone, builds, and completes, using each plan\'s results', async () => {
    const world = World.generate({ seed: 3, villagerCount: 10 });
    const time = new ManualTime(Date.UTC(2026, 11, 5, 9));
    const model = new Recording(new ScriptedDirectorModel());
    const director = new Director({ world, model, clock: time, scheduler: time, settings: { followUpGapMs: 5_000 } });
    const events: DirectorEvent[] = [];
    director.on((e) => events.push(e));
    const damsBefore = world.features().filter((f) => f.kind === 'dam').length;

    director.instruct('dam the stream by forest_2');
    director.play();
    await live(world, time, director, 20 * 60_000, () => director.instructions().length === 0);

    expect(events.filter((e) => e.type === 'instructionCompleted').map((e) => e.instruction.text)).toEqual(['dam the stream by forest_2']);
    const dams = world.features().filter((f) => (f.kind === 'dam' || f.site?.partOf === 'dam') && f.placedBy === 'director');
    expect(dams.length, `dam pieces ${dams.length}, was ${damsBefore}`).toBeGreaterThan(0);

    // The goal took several plans, in order: gather wood, gather stone, then build.
    const started = events.flatMap((e) => (e.type === 'planApplied' ? e.outcomes.filter((o) => o.status === 'accepted').map((o) => o.intent.action) : []));
    expect(started[0]).toBe('chop_tree');
    expect(started.indexOf('gather_stone')).toBeGreaterThan(started.indexOf('chop_tree'));
    expect(started.at(-1)).toBe('build_dam');
    expect(events.filter((e) => e.type === 'planApplied').length).toBeGreaterThanOrEqual(3);

    // Each later prompt carried the previous plan's results and what the villager achieved.
    const later = model.requests.slice(1).map((r) => r.context);
    expect(later.some((c) => /Your last plan: started \w+ chop_tree @forest_\d+/.test(c))).toBe(true);
    expect(later.some((c) => /Since then: .*chopped down/.test(c))).toBe(true);
    const lastSituation = model.requests.at(-1)?.situation.instructions[0];
    expect(lastSituation?.progress['build_dam']).toBe(1);
    director.dispose();
  });
});

describe('feedback from real rejections', () => {
  it('passes the sim\'s refusal reason for user-protected ground into the next prompt', async () => {
    const world = World.generate({ seed: 3, villagerCount: 4 });
    const forest = world.landmarks().find((l) => l.id === 'forest_2');
    if (forest === undefined) throw new Error('seed 3 has a forest_2');
    world.applyUserEdit({ type: 'protectZone', id: 'grove', label: 'sacred grove', rect: forest.bounds });
    const villager = world.villagers()[0]?.id ?? '';
    const time = new ManualTime(Date.UTC(2026, 11, 5, 9));
    let calls = 0;
    const model: DirectorModel = {
      label: 'fixed',
      priceKey: 'local',
      plan: () => {
        calls++;
        return Promise.resolve({ ok: true, plan: { intents: calls === 1 ? [{ villager, action: 'chop_tree', target: { landmark: 'forest_2' } }] : [], placements: [], note: '', completed: [] }, usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, calls: 1 });
      },
    };
    const recording = new Recording(model);
    const director = new Director({ world, model: recording, clock: time, scheduler: time });
    const events: DirectorEvent[] = [];
    director.on((e) => events.push(e));
    director.instruct('chop trees in forest_2');
    director.play();
    await live(world, time, director, 200, () => false);
    const outcome = events.find((e) => e.type === 'planApplied')?.outcomes[0];
    expect(outcome?.status).toBe('rejected');
    expect(outcome?.message.length).toBeGreaterThan(5);
    // The prompt says protected things are off limits, and the next one carries the reason.
    expect(recording.requests[0]?.context).toContain('Protected by the user (never change): sacred grove');
    director.instruct('try again');
    await live(world, time, director, 200, () => false);
    expect(recording.requests[1]?.context).toContain(`${villager} chop_tree @forest_2: REFUSED ${outcome?.code ?? ''} - ${outcome?.message ?? ''}`);
    director.dispose();
  });
});
