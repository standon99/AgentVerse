import { describe, expect, it } from 'vitest';
import { AsciiMap, World } from '@agentverse/sim';
import { Director } from './director.js';
import type { DirectorEvent } from './events.js';
import type { DirectorModel, PlanRequest, PlanResult } from './model/director-model.js';
import { ScriptedDirectorModel } from './model/scripted-director-model.js';
import type { DirectorPlan, PlanPlacement } from './plan.js';
import { buildPrompt, estimateTokens } from './prompt/prompt-builder.js';
import { buildPlanSchema, readPlanReply } from './plan.js';
import { ManualTime } from './time.js';

const USAGE = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

class Scripted implements DirectorModel {
  readonly label = 'fake';
  readonly priceKey = 'local';
  readonly requests: PlanRequest[] = [];
  plans: DirectorPlan[] = [];
  plan(request: PlanRequest): Promise<PlanResult> {
    this.requests.push(request);
    const next = this.plans.shift() ?? { intents: [], placements: [], note: '', completed: [] };
    return Promise.resolve({ ok: true, plan: next, usage: USAGE, calls: 1 });
  }
}

/** Steps world and director together, 100 ms at a time, until `done` or the limit. */
async function live(world: World, time: ManualTime, director: Director, maxMs: number, done: () => boolean): Promise<void> {
  for (let t = 0; t < maxMs; t += 100) {
    world.step(100);
    time.advance(100);
    await director.settle();
    if (done()) return;
  }
}

describe('placements in director plans', () => {
  it('are submitted with the intents, reported back, and a refused one is never resent unchanged', async () => {
    const world = World.generate({ seed: 3, villagerCount: 4 });
    const time = new ManualTime(Date.UTC(2026, 11, 5, 9));
    const model = new Scripted();
    const anchor = world.villagers()[0]?.id ?? '';
    const bad: PlanPlacement = { place: 'castle', near: anchor };
    model.plans = [
      { intents: [], placements: [{ place: 'hut', near: anchor }, bad], note: 'A hut.', completed: [] },
      { intents: [], placements: [bad], note: 'Again.', completed: [] },
    ];
    const director = new Director({ world, model, clock: time, scheduler: time, settings: { followUpGapMs: 2_000 } });
    const events: DirectorEvent[] = [];
    director.on((e) => events.push(e));
    director.instruct('build a hut');
    director.play();
    await live(world, time, director, 1000, () => false);
    const first = events.find((e) => e.type === 'planApplied');
    expect(first?.type === 'planApplied' && first.placements.map((p) => p.status)).toEqual(['accepted', 'rejected']);
    expect(world.sites()).toHaveLength(1);
    expect(director.instructions()[0]?.progress['place:hut']).toBe(1);

    director.instruct('and another thing');
    await live(world, time, director, 1000, () => false);
    const context = model.requests[1]?.context ?? '';
    expect(context).toContain(`Your last placements: place hut near ${anchor} -> a hut (2 by 2)`);
    expect(context).toContain('A hut is better beside a road.');
    expect(context).toContain(`place castle near ${anchor}: REFUSED unknown_placeable`);
    expect(context).toMatch(/Being built \(placement kind@x,y/);
    const second = events.filter((e) => e.type === 'planApplied')[1];
    expect(second?.type === 'planApplied' && second.placements[0]?.status).toBe('repeat');
    director.dispose();
  });

  it('the reply schema checks placements: unknown kinds and places are caught before anything is sent', () => {
    const world = World.generate({ seed: 3, villagerCount: 2 });
    const schema = buildPlanSchema(world.describeActions().intentSchema, world.describePlaceables().placementSchema);
    const plan = (placements: unknown[]): string => JSON.stringify({ intents: [], placements, note: '', completed: [] });
    expect(readPlanReply(plan([{ place: 'hut', near: world.villagers()[0]?.id }]), schema).ok).toBe(true);
    expect(readPlanReply(plan([{ place: 'road', from: world.villagers()[0]?.id, to: world.landmarks()[0]?.id }]), schema).ok).toBe(true);
    const bad = readPlanReply(plan([{ place: 'castle', near: 'nowhere' }]), schema);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.problems.join(' ')).toContain('matches none of the 4 allowed forms');
  });
});

describe('prompt size for a busy 30-villager town', () => {
  it('stays under 6,000 tokens with sites, farms, bridges, weather and custom kinds', () => {
    const world = World.generate({ seed: 3, villagerCount: 30 });
    const a = world.villagers()[0]?.id ?? '';
    const stream = world.landmarks().find((l) => l.kind === 'stream')?.id ?? '';
    for (let i = 0; i < 10; i++) world.registerCustomKind({ id: `custom:banner_${i}`, title: `Banner ${i}`, description: 'A banner.', category: 'decoration', footprint: { w: 1, h: 1 }, blocksMovement: false, build: { instant: true } });
    for (const p of [
      { placeable: 'farm_plot', near: a },
      { placeable: 'hut', near: a },
      { placeable: 'hut', near: a },
      { placeable: 'well', near: a },
      { placeable: 'bridge', near: stream },
      { placeable: 'road', from: a, to: stream },
      { placeable: 'storehouse', near: a },
    ]) world.place({ ...p, source: 'director' });
    world.step(15 * 60_000);
    world.place({ placeable: 'fence', around: world.landmarks().find((l) => l.kind === 'farm')?.id ?? a, source: 'director' });
    world.place({ placeable: 'market_stall', near: a, source: 'director' });
    world.setWeather('rain');
    const prompt = buildPrompt({
      description: world.describeActions(),
      placeables: world.describePlaceables(),
      theme: 'a busy medieval market town by the river',
      instructions: [{ id: 'i1', text: 'build a farming village by the stream', progress: { 'place:farm_plot': 1, 'built:hut': 2 } }],
      lastOutcomes: [],
      lastPlacements: [{ placement: { place: 'market_stall', near: a }, status: 'accepted', message: 'a market stall at 30,12' }],
      since: ['hut finished at 31,10'],
      digest: world.digest(),
    });
    const system = estimateTokens(prompt.system);
    const context = estimateTokens(prompt.context);
    console.info(`town prompt, 30 villagers: system ${prompt.system.length} chars ~${system} tokens; context ${prompt.context.length} chars ~${context} tokens; digest ${world.digest().length} chars; total ~${system + context}`);
    expect(prompt.context).toContain('Weather: rain');
    expect(prompt.context).toContain("The user's own placeables");
    expect(prompt.context).toContain('(+2 more custom kinds');
    // About 1,050 of these are the map grid at the end of the digest.
    expect(system + context).toBeLessThan(6000);
  });
});

describe('the scripted planner builds a village', () => {
  it('"build a farming village by the stream": places a bridge, farm, huts, well, road and fence; scripted life builds them; done', async () => {
    const world = World.generate({ seed: 3, villagerCount: 12 });
    const time = new ManualTime(Date.UTC(2026, 11, 5, 9));
    const director = new Director({ world, model: new ScriptedDirectorModel(), clock: time, scheduler: time, settings: { followUpGapMs: 5_000, cadenceMs: 30_000 } });
    const events: DirectorEvent[] = [];
    director.on((e) => events.push(e));
    director.instruct('build a farming village by the stream');
    director.play();
    await live(world, time, director, 90 * 60_000, () => director.instructions().length === 0);
    expect(events.filter((e) => e.type === 'instructionCompleted')).toHaveLength(1);
    const kinds = world.features().filter((f) => f.placedBy === 'director').map((f) => f.kind);
    for (const k of ['bridge', 'hut', 'well', 'fence']) expect(kinds).toContain(k);
    expect(kinds.filter((k) => k === 'hut')).toHaveLength(2);
    expect(world.landmarks().some((l) => l.kind === 'farm')).toBe(true);
    expect(world.landmarks().some((l) => l.kind === 'town')).toBe(true);
    const placed = events.flatMap((e) => (e.type === 'planApplied' ? e.placements.filter((p) => p.status === 'accepted').map((p) => p.placement.place) : []));
    expect(placed).toEqual(expect.arrayContaining(['bridge', 'farm_plot', 'hut', 'well', 'road', 'fence']));
    // Never two placements of one kind more than asked: the planner waits for builds.
    expect(placed.filter((p) => p === 'hut')).toHaveLength(2);
    console.info(new AsciiMap().render(world.map, { villagers: world.villagers() }).join('\n'));
    director.dispose();
  }, 60_000);
});

