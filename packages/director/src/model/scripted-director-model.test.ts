import { describe, expect, it } from 'vitest';
import { World, type VillagerView } from '@agent-village/sim';
import type { DirectorPlan } from '../plan.js';
import type { InstructionView, IntentOutcome, PlanSituation } from './director-model.js';
import { ScriptedDirectorModel } from './scripted-director-model.js';

const world = World.generate({ seed: 3, villagerCount: 6 });

function situation(instructions: InstructionView[], options: { villagers?: VillagerView[]; lastOutcomes?: IntentOutcome[] } = {}): PlanSituation {
  return {
    theme: '',
    instructions,
    villagers: options.villagers ?? world.villagers(),
    landmarks: world.landmarks().map((l) => ({ id: l.id, kind: l.kind, center: l.center })),
    lastOutcomes: options.lastOutcomes ?? [],
  };
}

async function plan(s: PlanSituation): Promise<DirectorPlan> {
  const result = await new ScriptedDirectorModel().plan({ system: '', context: '', schema: {}, situation: s });
  if (!result.ok) throw new Error(result.message);
  expect(result.usage).toEqual({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
  return result.plan;
}

const instruction = (text: string, progress: Record<string, number> = {}): InstructionView => ({ id: 'i1', text, progress });

describe('ScriptedDirectorModel reads simple instructions', () => {
  it('"chop trees in forest_2" sends three villagers, nearest first, to that forest', async () => {
    const p = await plan(situation([instruction('chop trees in forest_2')]));
    expect(p.intents).toHaveLength(3);
    for (const i of p.intents) expect(i).toMatchObject({ action: 'chop_tree', target: { landmark: 'forest_2' } });
    expect(p.completed).toEqual([]);
    expect(p.note).toContain('chop tree at forest_2');
  });

  it('"plant saplings" plants near each villager; a number sets how many', async () => {
    const p = await plan(situation([instruction('plant saplings')]));
    expect(p.intents.map((i) => i.action)).toEqual(['plant_sapling', 'plant_sapling', 'plant_sapling']);
    expect(p.intents[0]?.target).toBeUndefined();
    expect((await plan(situation([instruction('plant 5 saplings')]))).intents).toHaveLength(5);
  });

  it('"everyone fish at the lake" sends every free villager to the lake, never a busy one', async () => {
    const villagers = world.villagers().map((v, i) => (i === 0 ? { ...v, busy: { reason: 'writing tests' } } : v));
    const p = await plan(situation([instruction('everyone fish at the lake')], { villagers }));
    expect(p.intents).toHaveLength(villagers.length - 1);
    expect(p.intents.map((i) => i.villager)).not.toContain(villagers[0]?.id);
    for (const i of p.intents) expect(i).toMatchObject({ action: 'fish', target: { landmark: 'lake_1' } });
  });

  it('marks an instruction complete from its progress and assigns nothing more', async () => {
    const p = await plan(situation([instruction('chop trees in forest_2', { chop_tree: 3 })]));
    expect(p).toMatchObject({ intents: [], completed: ['i1'] });
  });

  it('says so when it does not understand, and leaves everyone alone with no instruction', async () => {
    const p = await plan(situation([instruction('compose a sonnet about turnips')]));
    expect(p.intents).toEqual([]);
    expect(p.note).toContain('do not understand');
    expect(await plan(situation([]))).toMatchObject({ intents: [], completed: [] });
  });
});

describe('ScriptedDirectorModel builds a dam in steps', () => {
  const carrying = (inv: Record<string, number>): VillagerView[] => world.villagers().map((v, i) => (i === 0 ? { ...v, inventory: inv } : v));

  it('has one builder chop, then gather stone, then build on the stream nearest the named place', async () => {
    const step1 = await plan(situation([instruction('dam the stream by forest_2')], { villagers: carrying({}) }));
    expect(step1.intents).toHaveLength(1);
    expect(step1.intents[0]?.action).toBe('chop_tree');

    const builder = world.villagers()[0]?.id;
    const step2 = await plan(situation([instruction('dam the stream by forest_2')], { villagers: carrying({ wood: 2 }) }));
    expect(step2.intents).toEqual([expect.objectContaining({ villager: builder, action: 'gather_stone' })]);

    const step3 = await plan(situation([instruction('dam the stream by forest_2')], { villagers: carrying({ wood: 2, stone: 1 }) }));
    const f2 = world.landmarks().find((l) => l.id === 'forest_2');
    const streams = world.landmarks().filter((l) => l.kind === 'stream');
    const d = (id: string): number => {
      const c = streams.find((s) => s.id === id)?.center ?? { x: 0, y: 0 };
      return Math.max(Math.abs(c.x - (f2?.center.x ?? 0)), Math.abs(c.y - (f2?.center.y ?? 0)));
    };
    const nearest = [...streams].sort((a, b) => d(a.id) - d(b.id))[0]?.id;
    expect(step3.intents).toEqual([{ villager: builder, action: 'build_dam', target: { landmark: nearest } }]);

    const done = await plan(situation([instruction('dam the stream by forest_2', { build_dam: 1 })]));
    expect(done.completed).toEqual(['i1']);
  });

  it('waits while its builder is still out gathering', async () => {
    const villagers = world.villagers().map((v, i) => (i === 0 ? { ...v, task: { actionId: 'chop_tree', source: 'director' as const, phase: 'performing' as const } } : v));
    const p = await plan(situation([instruction('dam the stream')], { villagers }));
    expect(p.intents).toEqual([]);
  });

  it('does not repeat a refused dam site; it tries the next stream', async () => {
    const builder = world.villagers()[0]?.id ?? '';
    const villagers = carrying({ wood: 2, stone: 1 });
    const first = await plan(situation([instruction('dam the stream')], { villagers }));
    const refusedSite = first.intents[0]?.target;
    const lastOutcomes: IntentOutcome[] = [{ intent: { villager: builder, action: 'build_dam', ...(refusedSite === undefined ? {} : { target: refusedSite }) }, status: 'rejected', code: 'target_unsuitable', message: 'no damable tile' }];
    const second = await plan(situation([instruction('dam the stream')], { villagers, lastOutcomes }));
    expect(second.intents[0]?.action).toBe('build_dam');
    expect(second.intents[0]?.target).not.toEqual(refusedSite);
  });
});
